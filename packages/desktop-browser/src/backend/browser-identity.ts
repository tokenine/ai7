export function sessionBrowserUserAgent(userAgent: string): string {
  // The app-name token follows the product rename (PurpleBot → Rakazo → Ai7);
  // strip every known variant so the UA reads as plain Chrome.
  return userAgent
    .replace(/\s(?:Electron|PurpleBot|Rakazo|Ai7)\/[^\s]+/gu, "")
    .replace(/(\sChrome\/\d+)\.[\d.]+/u, "$1.0.0.0");
}

export function browserRequestUserAgent(
  url: string,
  userAgent: string,
  electronVersion: string,
): string {
  const cleanAgent = sessionBrowserUserAgent(userAgent);
  const hostname = URL.parse(url)?.hostname.replace(/\.+$/u, "");
  if (hostname !== "accounts.google.com") return cleanAgent;
  return cleanAgent.replace(/(Chrome\/[^\s]+)/u, `$1 Electron/${electronVersion}`);
}

const GREASE_CHARACTERS = [" ", "(", ":", "-", ".", "/", ")", ";", "=", "?", "_"] as const;
const GREASE_VERSIONS = ["8", "99", "24"] as const;

export interface BrowserBrand {
  readonly brand: string;
  readonly version: string;
}

/**
 * The client-hints brand list real Chrome sends: Chromium + Google Chrome
 * with one GREASE entry whose position and version rotate per release. The
 * UA string advertises "Chrome", so the hint list must advertise the same
 * — a two-entry (unbranded Chromium) list contradicts it.
 */
export function browserBrandList(chromeVersion: string, full: boolean): BrowserBrand[] {
  const majorVersion = Number.parseInt(chromeVersion, 10);
  const greaseVersion = GREASE_VERSIONS[majorVersion % GREASE_VERSIONS.length] ?? "8";
  const grease: BrowserBrand = {
    brand: `Not${GREASE_CHARACTERS[majorVersion % GREASE_CHARACTERS.length]}A${
      GREASE_CHARACTERS[(majorVersion + 1) % GREASE_CHARACTERS.length]
    }Brand`,
    version: full ? `${greaseVersion}.0.0.0` : greaseVersion,
  };
  const version = full ? chromeVersion : String(majorVersion);
  const chromium: BrowserBrand = { brand: "Chromium", version };
  const chrome: BrowserBrand = { brand: "Google Chrome", version };
  // Both orders occur in the wild; Chrome and Chromium always stay adjacent.
  const brands: BrowserBrand[] =
    majorVersion % 2 === 0 ? [grease, chromium, chrome] : [chrome, chromium, grease];
  return brands;
}

export function serializeBrowserBrands(brands: readonly BrowserBrand[]): string {
  return brands.map((brand) => `"${brand.brand}";v="${brand.version}"`).join(", ");
}

export function browserClientHints(
  chromeVersion: string,
  platform: NodeJS.Platform,
): Record<string, string> {
  const platformName = platform === "darwin" ? "macOS" : platform === "win32" ? "Windows" : "Linux";
  return {
    "Sec-CH-UA": serializeBrowserBrands(browserBrandList(chromeVersion, false)),
    "Sec-CH-UA-Mobile": "?0",
    "Sec-CH-UA-Platform": `"${platformName}"`,
  };
}

export interface BrowserHintSystem {
  chromeVersion: string;
  platform: NodeJS.Platform;
  arch: string;
  systemVersion: string;
}

export function browserHighEntropyClientHints(system: BrowserHintSystem): Record<string, string> {
  const hints: Record<string, string> = {
    "Sec-CH-UA-Full-Version-List": serializeBrowserBrands(
      browserBrandList(system.chromeVersion, true),
    ),
    "Sec-CH-UA-Full-Version": `"${system.chromeVersion}"`,
    "Sec-CH-UA-Model": '""',
    "Sec-CH-UA-WoW64": "?0",
    "Sec-CH-UA-Form-Factors": '"Desktop"',
  };
  const arch = system.arch === "arm64" ? "arm" : system.arch === "x64" ? "x86" : undefined;
  if (arch) {
    hints["Sec-CH-UA-Arch"] = `"${arch}"`;
    hints["Sec-CH-UA-Bitness"] = '"64"';
  }
  const numbers = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?/u.exec(system.systemVersion);
  if (system.platform === "linux") hints["Sec-CH-UA-Platform-Version"] = '""';
  else if (numbers && system.platform === "darwin") {
    hints["Sec-CH-UA-Platform-Version"] = `"${numbers[1]}.${numbers[2] ?? 0}.${numbers[3] ?? 0}"`;
  }
  return hints;
}

export interface BrowserPageIdentity {
  readonly mobile: false;
  readonly brands: readonly BrowserBrand[];
  readonly fullVersionList: readonly BrowserBrand[];
  readonly platform: string;
  readonly platformVersion: string;
  readonly architecture: string;
  readonly bitness: string;
  readonly model: string;
  readonly uaFullVersion: string;
  readonly wow64: false;
  readonly formFactors: readonly string[];
  readonly languages: readonly string[];
}

const unquote = (value: string): string => value.replace(/"/gu, "");

/**
 * The JS-visible counterpart of the wire client hints (navigator.userAgentData,
 * navigator.languages). The preload injects this into page realms so probes
 * match the Sec-CH-UA* headers byte for byte.
 */
export function browserPageIdentity(
  system: BrowserHintSystem,
  languages: readonly string[],
): BrowserPageIdentity {
  const hints = browserHighEntropyClientHints(system);
  const platformName =
    system.platform === "darwin" ? "macOS" : system.platform === "win32" ? "Windows" : "Linux";
  return {
    mobile: false,
    brands: browserBrandList(system.chromeVersion, false),
    fullVersionList: browserBrandList(system.chromeVersion, true),
    platform: platformName,
    platformVersion: unquote(hints["Sec-CH-UA-Platform-Version"] ?? ""),
    architecture: unquote(hints["Sec-CH-UA-Arch"] ?? "x86"),
    bitness: unquote(hints["Sec-CH-UA-Bitness"] ?? "64"),
    model: "",
    uaFullVersion: system.chromeVersion,
    wow64: false,
    formFactors: ["Desktop"],
    languages: [...languages],
  };
}

const HINT_ORIGIN_LIMIT = 500;

export class BrowserHintRequests {
  readonly #origins = new Map<string, ReadonlySet<string>>();

  note(url: string, responseHeaders: Record<string, string[]> | undefined): void {
    const origin = URL.parse(url)?.origin;
    const header = Object.entries(responseHeaders ?? {}).find(
      ([name]) => name.toLowerCase() === "accept-ch",
    );
    if (!origin || !header) return;
    const names = header[1]
      .flatMap((value) => value.split(","))
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean);
    this.#origins.delete(origin);
    if (names.length === 0) return;
    this.#origins.set(origin, new Set(names));
    const oldest = this.#origins.keys().next().value;
    if (this.#origins.size > HINT_ORIGIN_LIMIT && oldest !== undefined)
      this.#origins.delete(oldest);
  }

  requested(url: string, pageUrl: string): ReadonlySet<string> | undefined {
    const origin = URL.parse(url)?.origin;
    if (!origin || URL.parse(pageUrl)?.origin !== origin) return undefined;
    return this.#origins.get(origin);
  }
}
