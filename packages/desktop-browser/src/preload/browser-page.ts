import { contextBridge, ipcRenderer } from "electron";

/**
 * Wire-fresh identity mirrored from the main process (browser-identity's
 * browserPageIdentity). Page-side probes must match the Sec-CH-UA* headers
 * and the Accept-Language header byte for byte, so the values are computed
 * in the main process from the same sources.
 */
interface PageIdentity {
  readonly mobile: boolean;
  readonly brands: ReadonlyArray<{ readonly brand: string; readonly version: string }>;
  readonly fullVersionList: ReadonlyArray<{ readonly brand: string; readonly version: string }>;
  readonly platform: string;
  readonly platformVersion: string;
  readonly architecture: string;
  readonly bitness: string;
  readonly model: string;
  readonly uaFullVersion: string;
  readonly wow64: boolean;
  readonly formFactors: readonly string[];
  readonly languages: readonly string[];
}

const PAGE_IDENTITY_CHANNEL = "openbot-browser:page-identity";

function fetchPageIdentity(): PageIdentity | undefined {
  try {
    const value = ipcRenderer.sendSync(PAGE_IDENTITY_CHANNEL) as unknown;
    if (
      typeof value === "object" &&
      value !== null &&
      Array.isArray((value as PageIdentity).brands) &&
      Array.isArray((value as PageIdentity).languages)
    ) {
      return value as PageIdentity;
    }
  } catch {}
  return undefined;
}

function matchChromePageValues(identity: PageIdentity | undefined): void {
  const nativesRequest = "matchChromePageValues:natives";
  const onWindows = navigator.userAgent.includes("Windows");
  const onMac = navigator.userAgent.includes("Macintosh");
  const frameWidth = onWindows ? 16 : 0;
  const toolbarHeight = onWindows ? 87 : 85;

  const isGlobal = (value: Window | null): value is Window & typeof globalThis => {
    try {
      return value !== null && "Function" in value && typeof value.Function === "function";
    } catch {
      return false;
    }
  };

  const sharedNatives = (): WeakMap<object, string> => {
    let shared: WeakMap<object, string> | undefined;
    let frame: Window = window;
    try {
      while (frame.parent !== frame) {
        frame = frame.parent;
        if (!isGlobal(frame)) continue;
        const request: { [nativesRequest]: WeakMap<object, string> | undefined } = {
          [nativesRequest]: undefined,
        };
        try {
          frame.Function.prototype.toString.call(request);
        } catch {}
        shared = request[nativesRequest] ?? shared;
      }
    } catch {}
    return shared ?? new WeakMap<object, string>();
  };
  const natives = sharedNatives();

  const removeTrapFrame = (error: unknown): void => {
    try {
      if (
        typeof error === "object" &&
        error !== null &&
        "stack" in error &&
        typeof error.stack === "string"
      ) {
        const lines = error.stack.split("\n");
        const trap = lines.findIndex(
          (line, index) =>
            index > 0 &&
            /^\s+at Object\.(?:apply|setPrototypeOf) \(<anonymous>:\d+:\d+\)$/.test(line),
        );
        if (trap > 0) {
          lines.splice(trap, 1);
          error.stack = lines.join("\n");
        }
      }
    } catch {}
  };

  const callWith = (method: unknown, self: unknown, args: unknown[]): unknown =>
    (method as (...callArgs: unknown[]) => unknown).apply(self, args);

  const asObject = (value: unknown): object => value as object;

  const nativeProxy = <Method extends (...args: never[]) => unknown>(
    realm: typeof globalThis,
    method: Method,
    apply: NonNullable<ProxyHandler<Method>["apply"]>,
  ): Method => {
    const proxy: Method = new Proxy(method, {
      apply,
      setPrototypeOf: (inner, prototype: object | null) => {
        for (let next = prototype, depth = 0; next !== null && depth < 10_000; depth += 1) {
          if (next === proxy || next === inner) {
            const error = new realm.TypeError("Cyclic __proto__ value");
            removeTrapFrame(error);
            throw error;
          }
          next = Object.getPrototypeOf(next);
        }
        return Reflect.setPrototypeOf(inner, prototype);
      },
    });
    return proxy;
  };

  /**
   * Wraps an own accessor. The natives map is shared across frames, so a
   * getter already registered there marks the realm as patched — subframe
   * preloads and parent recursion land here instead of double wrapping.
   */
  const wrapGetter = <
    Owner extends typeof globalThis | HTMLIFrameElement,
    Key extends keyof Owner & string,
  >(
    realm: typeof globalThis,
    owner: Owner,
    key: Key,
    fix: (value: Owner[Key]) => Owner[Key],
  ): void => {
    const descriptor = Object.getOwnPropertyDescriptor(owner, key);
    const get = descriptor?.get;
    if (!descriptor || !get || natives.has(get)) return;
    const wrapped = nativeProxy(realm, get, (method, self: unknown) => {
      let value: Owner[Key];
      try {
        value = method.call(self);
      } catch (error) {
        removeTrapFrame(error);
        throw error;
      }
      return fix(value);
    });
    natives.set(wrapped, `get ${key}`);
    Object.defineProperty(owner, key, { ...descriptor, get: wrapped });
  };

  /** Wraps or defines a prototype accessor with a replacement value. */
  const patchPrototypeGetter = (
    realm: typeof globalThis,
    prototype: object,
    key: string,
    fix: (value: unknown) => unknown,
  ): void => {
    const descriptor = Object.getOwnPropertyDescriptor(prototype, key);
    if (descriptor) {
      const get = descriptor.get;
      if (!get || natives.has(get)) return;
      const wrapped = nativeProxy(realm, get, (method, self: unknown) => {
        let value: unknown;
        try {
          value = method.call(self);
        } catch (error) {
          removeTrapFrame(error);
          throw error;
        }
        return fix(value);
      });
      natives.set(wrapped, `get ${key}`);
      Object.defineProperty(prototype, key, { ...descriptor, get: wrapped });
      return;
    }
    const get = nativeProxy(
      realm,
      () => undefined,
      () => fix(undefined),
    );
    natives.set(get, `get ${key}`);
    Object.defineProperty(prototype, key, { get, configurable: true, enumerable: true });
  };

  const patchValue = (
    realm: typeof globalThis,
    prototype: object,
    key: string,
    apply: (method: unknown, self: unknown, args: unknown[]) => unknown,
  ): void => {
    const descriptor = Object.getOwnPropertyDescriptor(prototype, key);
    if (!descriptor || typeof descriptor.value !== "function" || natives.has(descriptor.value))
      return;
    const patched = nativeProxy(
      realm,
      descriptor.value,
      (method, self: unknown, args: unknown[]) => {
        try {
          return apply(method, self, args);
        } catch (error) {
          removeTrapFrame(error);
          throw error;
        }
      },
    );
    natives.set(patched, key);
    Object.defineProperty(prototype, key, { ...descriptor, value: patched });
  };

  const securityKeyTransports = new Set(["usb", "nfc", "ble", "smart-card"]);
  const opensPasskeyDialog = (options: CredentialRequestOptions | null | undefined): boolean => {
    try {
      const publicKey = options?.publicKey;
      if (!publicKey || options.mediation === "conditional" || options.signal?.aborted)
        return false;
      if (
        "hints" in publicKey &&
        Array.isArray(publicKey.hints) &&
        publicKey.hints.includes("security-key")
      ) {
        return false;
      }
      return !Array.from(publicKey.allowCredentials ?? []).some((credential) => {
        const transports = Array.from(credential.transports ?? []);
        return (
          transports.length === 0 ||
          transports.some((transport) => securityKeyTransports.has(transport))
        );
      });
    } catch {
      return false;
    }
  };

  const refusePasskeyDialogs = (target: typeof globalThis): void => {
    if (!("CredentialsContainer" in target)) return;
    patchValue(target, target.CredentialsContainer.prototype, "get", (method, self, args) => {
      if (
        self instanceof target.CredentialsContainer &&
        opensPasskeyDialog(args[0] as CredentialRequestOptions | undefined)
      ) {
        return target.Promise.reject(
          new target.DOMException(
            "The operation either timed out or was not allowed. See: https://www.w3.org/TR/webauthn-2/#sctn-privacy-considerations-client.",
            "NotAllowedError",
          ),
        );
      }
      return (method as (...fnArgs: unknown[]) => unknown).apply(self, args);
    });
  };

  const refusePrintDialogs = (target: typeof globalThis): void => {
    const descriptor = Object.getOwnPropertyDescriptor(target, "print");
    if (!descriptor || typeof descriptor.value !== "function" || natives.has(descriptor.value))
      return;
    const print = nativeProxy(target, descriptor.value, () => undefined);
    natives.set(asObject(print), "print");
    Object.defineProperty(target, "print", { ...descriptor, value: print });
  };

  const debugVendor = 0x9245; // WEBGL_debug_renderer_info.UNMASKED_VENDOR_WEBGL
  const debugRenderer = 0x9246; // WEBGL_debug_renderer_info.UNMASKED_RENDERER_WEBGL
  const laptopGpu = {
    [debugVendor]: "Google Inc. (Intel)",
    [debugRenderer]: "ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 (KBL GT2), OpenGL 4.6)",
  };
  const replaceSoftwareGpuName = (target: typeof globalThis): void => {
    for (const context of [target.WebGLRenderingContext, target.WebGL2RenderingContext]) {
      const prototype = context?.prototype;
      const descriptor = prototype && Object.getOwnPropertyDescriptor(prototype, "getParameter");
      if (!descriptor || typeof descriptor.value !== "function" || natives.has(descriptor.value))
        continue;
      const getParameter = nativeProxy(
        target,
        prototype.getParameter,
        (method, self: unknown, args: [number]) => {
          let value: unknown;
          try {
            value = method.apply(self, args);
          } catch (error) {
            removeTrapFrame(error);
            throw error;
          }
          const name = args[0];
          if (typeof value !== "string" || (name !== debugVendor && name !== debugRenderer))
            return value;
          const renderer = name === debugRenderer ? value : method.call(self, debugRenderer);
          return typeof renderer === "string" && /SwiftShader/i.test(renderer)
            ? laptopGpu[name]
            : value;
        },
      );
      natives.set(asObject(getParameter), "getParameter");
      Object.defineProperty(prototype, "getParameter", { ...descriptor, value: getParameter });
    }
  };

  const chromeValues = (target: typeof globalThis) => {
    const performance = target.performance;
    const navigation = (): PerformanceNavigationTiming | undefined => {
      const entry = performance.getEntriesByType("navigation")[0];
      return entry instanceof target.PerformanceNavigationTiming ? entry : undefined;
    };
    const seconds = (offset: number | undefined) =>
      offset ? (performance.timeOrigin + offset) / 1000 : 0;
    const methods = {
      loadTimes() {
        const entry = navigation();
        const protocol = entry?.nextHopProtocol ?? "";
        const multiplexed = protocol === "h2" || protocol === "h3";
        const paint = performance.getEntriesByName("first-paint")[0];
        const navigationType =
          entry?.type === "reload"
            ? "Reload"
            : entry?.type === "back_forward"
              ? "BackForward"
              : "Other";
        return {
          requestTime: performance.timeOrigin / 1000,
          startLoadTime: performance.timeOrigin / 1000,
          commitLoadTime: seconds(entry?.responseStart),
          finishDocumentLoadTime: seconds(entry?.domContentLoadedEventEnd),
          finishLoadTime: seconds(entry?.loadEventEnd),
          firstPaintTime: seconds(paint?.startTime),
          firstPaintAfterLoadTime: 0,
          navigationType,
          wasFetchedViaSpdy: multiplexed,
          wasNpnNegotiated: multiplexed,
          npnNegotiatedProtocol: multiplexed ? protocol : "unknown",
          wasAlternateProtocolAvailable: false,
          connectionInfo: protocol || "http/1.1",
        };
      },
      csi() {
        const entry = navigation();
        return {
          startE: Math.round(performance.timeOrigin),
          onloadT: Math.round(performance.timeOrigin + (entry?.domContentLoadedEventEnd ?? 0)),
          pageT: performance.now(),
          tran: 15,
        };
      },
    };
    const app = {
      isInstalled: false,
      InstallState: {
        DISABLED: "disabled",
        INSTALLED: "installed",
        NOT_INSTALLED: "not_installed",
      },
      RunningState: { CANNOT_RUN: "cannot_run", READY_TO_RUN: "ready_to_run", RUNNING: "running" },
      getDetails() {
        return null;
      },
      getIsInstalled() {
        return false;
      },
      installState(callback?: unknown) {
        if (typeof callback === "function") callback("not_installed");
      },
      runningState() {
        return "cannot_run";
      },
    };
    for (const name of ["getDetails", "getIsInstalled", "installState", "runningState"] as const) {
      natives.set(app[name], name);
    }
    natives.set(asObject(methods.loadTimes), "loadTimes");
    natives.set(asObject(methods.csi), "csi");
    return { loadTimes: methods.loadTimes, csi: methods.csi, app };
  };

  const chromeRuntimeValues = (target: typeof globalThis) => {
    const webPageOnly = (methodName: string): (() => never) => {
      const refuse = (): never => {
        const error = new target.TypeError(
          `Error in invocation of runtime.${methodName}: chrome.runtime.${methodName}() called from a webpage context.`,
        );
        removeTrapFrame(error);
        throw error;
      };
      natives.set(refuse, methodName);
      return refuse;
    };
    const runtime: Record<string, unknown> = {
      OnInstalledReason: {
        CHROME_UPDATE: "chrome_update",
        INSTALL: "install",
        SHARED_MODULE_UPDATE: "shared_module_update",
        UPDATE: "update",
      },
      OnRestartRequiredReason: {
        APP_UPDATE: "app_update",
        OS_UPDATE: "os_update",
        PERIODIC: "periodic",
      },
      PlatformArch: {
        ARM: "arm",
        ARM64: "arm64",
        MIPS: "mips",
        MIPS64: "mips64",
        X86_32: "x86-32",
        X86_64: "x86-64",
      },
      PlatformNaclArch: {
        ARM: "arm",
        MIPS: "mips",
        MIPS64: "mips64",
        X86_32: "x86-32",
        X86_64: "x86-64",
      },
      PlatformOs: {
        MAC: "mac",
        WIN: "win",
        ANDROID: "android",
        CROS: "cros",
        LINUX: "linux",
        OPENBSD: "openbsd",
      },
      RequestUpdateCheckStatus: {
        NO_UPDATE: "no_update",
        THROTTLED: "throttled",
        UPDATE_AVAILABLE: "update_available",
      },
      connect: webPageOnly("connect"),
      sendMessage: webPageOnly("sendMessage"),
      id: undefined,
    };
    return runtime;
  };

  const installChromeObject = (target: typeof globalThis): void => {
    const existing = "chrome" in target && typeof target.chrome === "object" ? target.chrome : null;
    const complete =
      existing !== null && "loadTimes" in existing && typeof existing.loadTimes === "function";
    if (complete) return;
    const chrome = existing ?? {};
    for (const [key, value] of Object.entries(chromeValues(target))) {
      Object.defineProperty(chrome, key, {
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
    if (!("runtime" in chrome)) {
      Object.defineProperty(chrome, "runtime", {
        value: chromeRuntimeValues(target),
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
    if (chrome !== existing) {
      Object.defineProperty(target, "chrome", {
        value: chrome,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
  };

  const cloneBrand = (brand: { readonly brand: string; readonly version: string }) => ({
    brand: brand.brand,
    version: brand.version,
  });

  const installNavigatorIdentity = (
    target: typeof globalThis,
    pageIdentity: PageIdentity | undefined,
  ): void => {
    if (!pageIdentity) return;
    const prototype = target.Navigator?.prototype;
    if (!prototype) return;

    if (pageIdentity.languages.length > 0) {
      patchPrototypeGetter(target, prototype, "languages", () => [...pageIdentity.languages]);
      patchPrototypeGetter(target, prototype, "language", () => pageIdentity.languages[0]);
    }

    // Electron may ship its own userAgentData (2-brand Chromium list) that
    // contradicts our 3-brand wire headers — always replace it with the
    // wire-fresh identity, whether or not a native getter exists.
    const existingUaData = Object.getOwnPropertyDescriptor(prototype, "userAgentData");
    if (!(existingUaData?.get && natives.has(existingUaData.get))) {
      const data: Record<string, unknown> = {
        brands: Object.freeze(
          pageIdentity.brands.map(cloneBrand).map((brand) => Object.freeze(brand)),
        ),
        mobile: pageIdentity.mobile === true,
        platform: pageIdentity.platform,
      };
      const highEntropy = (hint: string): unknown => {
        switch (hint) {
          case "architecture":
            return pageIdentity.architecture;
          case "bitness":
            return pageIdentity.bitness;
          case "formFactors":
            return [...pageIdentity.formFactors];
          case "fullVersionList":
            return pageIdentity.fullVersionList.map(cloneBrand);
          case "model":
            return pageIdentity.model;
          case "platform":
            return pageIdentity.platform;
          case "platformVersion":
            return pageIdentity.platformVersion;
          case "uaFullVersion":
            return pageIdentity.uaFullVersion;
          case "wow64":
            return pageIdentity.wow64 === true;
          default:
            return undefined;
        }
      };
      data.getHighEntropyValues = nativeProxy(
        target,
        function getHighEntropyValues(hints: unknown) {
          const list = Array.isArray(hints) ? hints.map((hint) => String(hint)) : [];
          const values: Record<string, unknown> = {};
          for (const hint of list) {
            const value = highEntropy(hint);
            if (value !== undefined) values[hint] = value;
          }
          return target.Promise.resolve(values);
        },
        (method, self: unknown, args: unknown[]) => callWith(method, self, args),
      );
      data.toJSON = nativeProxy(
        target,
        function toJSON() {
          return { brands: data.brands, mobile: data.mobile, platform: data.platform };
        },
        (method) => method(),
      );
      natives.set(asObject(data.getHighEntropyValues), "getHighEntropyValues");
      natives.set(asObject(data.toJSON), "toJSON");
      let cached: unknown;
      const get = nativeProxy(
        target,
        function userAgentData() {
          cached ??= Object.freeze({
            brands: data.brands,
            mobile: data.mobile,
            platform: data.platform,
            getHighEntropyValues: data.getHighEntropyValues,
            toJSON: data.toJSON,
          });
          return cached;
        },
        (method, self: unknown) => method.call(self),
      );
      natives.set(asObject(get), "get userAgentData");
      if (existingUaData)
        Object.defineProperty(prototype, "userAgentData", { ...existingUaData, get });
      else
        Object.defineProperty(prototype, "userAgentData", {
          get,
          configurable: true,
          enumerable: true,
        });
    }
  };

  // Real Chrome's desktop PDF plugin set: five named plugins sharing the
  // internal PDF viewer, plus two PDF mime types. Electron ships without
  // them, and an empty plugins array is a classic automation tell.
  const PDF_MIME_TYPES: ReadonlyArray<readonly [string, string, string]> = [
    ["application/pdf", "pdf", "Portable Document Format"],
    ["text/pdf", "pdf", "Portable Document Format"],
  ];
  const PDF_PLUGIN_NAMES: readonly string[] = [
    "PDF Viewer",
    "Chrome PDF Viewer",
    "Chromium PDF Viewer",
    "Microsoft Edge PDF Viewer",
    "WebKit built-in PDF",
  ];

  const installPdfPlugins = (target: typeof globalThis): void => {
    const prototype = target.Navigator?.prototype;
    const pluginPrototype = target.Plugin?.prototype;
    const pluginArrayPrototype = target.PluginArray?.prototype;
    const mimeTypePrototype = target.MimeType?.prototype;
    const mimeTypeArrayPrototype = target.MimeTypeArray?.prototype;
    if (
      !prototype ||
      !pluginPrototype ||
      !pluginArrayPrototype ||
      !mimeTypePrototype ||
      !mimeTypeArrayPrototype
    )
      return;
    const existingPlugins = Object.getOwnPropertyDescriptor(prototype, "plugins");
    if (existingPlugins?.get && natives.has(existingPlugins.get)) return;

    const buildPlugin = (name: string): Record<string | symbol, unknown> => {
      const plugin: Record<string | symbol, unknown> = {
        length: PDF_MIME_TYPES.length,
        name,
        filename: "internal-pdf-viewer",
        description: "Portable Document Format",
      };
      const mimes = PDF_MIME_TYPES.map(([type, suffixes, description]) => {
        const mimeType: Record<string | symbol, unknown> = {
          type,
          suffixes,
          description,
          enabledPlugin: null,
        };
        Object.setPrototypeOf(mimeType, mimeTypePrototype);
        return mimeType;
      });
      mimes.forEach((mimeType, index) => {
        plugin[String(index)] = mimeType;
        mimeType.enabledPlugin = plugin;
      });
      plugin.item = nativeProxy(
        target,
        function item(index: number) {
          return mimes[index] ?? null;
        },
        (method, self: unknown, args: unknown[]) => callWith(method, self, args),
      );
      plugin.namedItem = nativeProxy(
        target,
        function namedItem(name: string) {
          return mimes.find((mimeType) => mimeType.type === name) ?? null;
        },
        (method, self: unknown, args: unknown[]) => callWith(method, self, args),
      );
      plugin[Symbol.iterator] = nativeProxy(
        target,
        function values() {
          let index = 0;
          const iterator = {
            next: () =>
              index < mimes.length
                ? { value: mimes[index++], done: false }
                : { value: undefined, done: true },
          };
          return iterator;
        },
        (method) => method(),
      );
      natives.set(asObject(plugin.item), "item");
      natives.set(asObject(plugin.namedItem), "namedItem");
      natives.set(asObject(plugin[Symbol.iterator]), "values");
      Object.setPrototypeOf(plugin, pluginPrototype);
      return plugin;
    };

    const plugins = PDF_PLUGIN_NAMES.map(buildPlugin);
    const mimeTypes = PDF_MIME_TYPES.map(([type, suffixes, description]) => {
      const mimeType: Record<string | symbol, unknown> = {
        type,
        suffixes,
        description,
        enabledPlugin: plugins[1],
      };
      Object.setPrototypeOf(mimeType, mimeTypePrototype);
      return mimeType;
    });

    const pluginArray: Record<string | symbol, unknown> = { length: plugins.length };
    plugins.forEach((plugin, index) => {
      pluginArray[String(index)] = plugin;
      pluginArray[plugin.name as string] = plugin;
    });
    pluginArray.item = nativeProxy(
      target,
      function item(index: number) {
        return plugins[index] ?? null;
      },
      (method, self: unknown, args: unknown[]) => callWith(method, self, args),
    );
    pluginArray.namedItem = nativeProxy(
      target,
      function namedItem(name: string) {
        return plugins.find((plugin) => plugin.name === name) ?? null;
      },
      (method, self: unknown, args: unknown[]) => callWith(method, self, args),
    );
    pluginArray.refresh = nativeProxy(
      target,
      function refresh() {},
      () => undefined,
    );
    natives.set(asObject(pluginArray.item), "item");
    natives.set(asObject(pluginArray.namedItem), "namedItem");
    natives.set(asObject(pluginArray.refresh), "refresh");
    Object.setPrototypeOf(pluginArray, pluginArrayPrototype);

    const mimeTypeArray: Record<string | symbol, unknown> = { length: mimeTypes.length };
    mimeTypes.forEach((mimeType, index) => {
      mimeTypeArray[String(index)] = mimeType;
      mimeTypeArray[mimeType.type as string] = mimeType;
    });
    mimeTypeArray.item = nativeProxy(
      target,
      function item(index: number) {
        return mimeTypes[index] ?? null;
      },
      (method, self: unknown, args: unknown[]) => callWith(method, self, args),
    );
    mimeTypeArray.namedItem = nativeProxy(
      target,
      function namedItem(name: string) {
        return mimeTypes.find((mimeType) => mimeType.type === name) ?? null;
      },
      (method, self: unknown, args: unknown[]) => callWith(method, self, args),
    );
    natives.set(asObject(mimeTypeArray.item), "item");
    natives.set(asObject(mimeTypeArray.namedItem), "namedItem");
    Object.setPrototypeOf(mimeTypeArray, mimeTypeArrayPrototype);

    let cachedPlugins: unknown;
    let cachedMimeTypes: unknown;
    const pluginsGet = nativeProxy(
      target,
      function plugins() {
        cachedPlugins ??= Object.freeze(pluginArray);
        return cachedPlugins;
      },
      (method, self: unknown) => method.call(self),
    );
    const mimeTypesGet = nativeProxy(
      target,
      function mimeTypes() {
        cachedMimeTypes ??= Object.freeze(mimeTypeArray);
        return cachedMimeTypes;
      },
      (method, self: unknown) => method.call(self),
    );
    natives.set(asObject(pluginsGet), "get plugins");
    natives.set(asObject(mimeTypesGet), "get mimeTypes");
    const pluginsDescriptor = Object.getOwnPropertyDescriptor(prototype, "plugins");
    const mimeTypesDescriptor = Object.getOwnPropertyDescriptor(prototype, "mimeTypes");
    if (pluginsDescriptor)
      Object.defineProperty(prototype, "plugins", { ...pluginsDescriptor, get: pluginsGet });
    else
      Object.defineProperty(prototype, "plugins", {
        get: pluginsGet,
        configurable: true,
        enumerable: true,
      });
    if (mimeTypesDescriptor)
      Object.defineProperty(prototype, "mimeTypes", { ...mimeTypesDescriptor, get: mimeTypesGet });
    else
      Object.defineProperty(prototype, "mimeTypes", {
        get: mimeTypesGet,
        configurable: true,
        enumerable: true,
      });
  };

  const install = (target: typeof globalThis): void => {
    const functionPrototype = target.Function.prototype;
    if (!natives.has(functionPrototype.toString)) {
      const maskedToString = nativeProxy(
        target,
        functionPrototype.toString,
        (method, self: unknown) => {
          if (typeof self === "object" && self !== null && nativesRequest in self) {
            Object.defineProperty(self, nativesRequest, { value: natives });
            return "";
          }
          const name = typeof self === "function" ? natives.get(self) : undefined;
          if (name !== undefined) return `function ${name}() { [native code] }`;
          try {
            return method.call(self);
          } catch (error) {
            removeTrapFrame(error);
            throw error;
          }
        },
      );
      natives.set(asObject(maskedToString), "toString");
      Object.defineProperty(functionPrototype, "toString", { value: maskedToString });
    }
    if (onMac) refusePasskeyDialogs(target);
    refusePrintDialogs(target);
    // Software GPU strings leak on any platform; swap them wherever seen.
    replaceSoftwareGpuName(target);
    installChromeObject(target);
    installNavigatorIdentity(target, identity);
    installPdfPlugins(target);

    const innerSize = (key: "innerWidth" | "innerHeight"): number => {
      try {
        return target.top?.[key] ?? target[key];
      } catch {
        return target[key];
      }
    };
    wrapGetter(target, target, "outerWidth", (value) =>
      value < innerSize("innerWidth") ? innerSize("innerWidth") + frameWidth : value,
    );
    wrapGetter(target, target, "outerHeight", (value) =>
      value <= innerSize("innerHeight") ? innerSize("innerHeight") + toolbarHeight : value,
    );
    for (const key of ["screenX", "screenY", "screenLeft", "screenTop"] as const) {
      wrapGetter(target, target, key, (value) => (value <= -10_000 ? 0 : value));
    }
    wrapGetter(target, target.HTMLIFrameElement.prototype, "contentWindow", (value) => {
      if (isGlobal(value)) {
        try {
          install(value);
        } catch {}
      }
      return value;
    });
    wrapGetter(target, target.HTMLIFrameElement.prototype, "contentDocument", (value) => {
      const view = value?.defaultView ?? null;
      if (isGlobal(view)) {
        try {
          install(view);
        } catch {}
      }
      return value;
    });
  };

  install(globalThis);
}

contextBridge.executeInMainWorld({ func: matchChromePageValues, args: [fetchPageIdentity()] });
