/**
 * PurpleBot-style built-in browser for the rakazo desktop app (user-facing).
 *
 * The vendored @rakazo/desktop-browser package hosts tabs as WebContentsViews.
 * The chrome window registers itself as the browser host's picture-in-picture
 * window and switches the display target to "picture-in-picture", so the active
 * tab's view mounts under the HTML tab strip. Tab/session restore is skipped —
 * tabs live for the app session only.
 */

import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { HostBrowserToolCall } from "@rakazo/adapters/host-computer-protocol";
import type { DynamicToolCallParams, DynamicToolResult } from "@rakazo/desktop-browser";
import { BrowserHost } from "@rakazo/desktop-browser";
import { Effect } from "effect";
import { app, BrowserWindow, ipcMain } from "electron";
import { desktop } from "../desktop-state.js";

const STRIP_HEIGHT = 72;
const HOME_URL = "https://www.google.com";
// Bundled into dist/main.js (ESM) — resolve the dist directory from this module.
const distDir = fileURLToPath(new URL(".", import.meta.url));

let host: BrowserHost | null = null;
let chromeWindow: BrowserWindow | null = null;

function ensureHost(): BrowserHost {
  if (host && !isDestroyed(host)) return host;
  const mainWindow = desktop.mainWindow;
  if (!mainWindow || mainWindow.isDestroyed()) throw new Error("The main window is not available.");
  host = new BrowserHost(
    mainWindow,
    app.getPath("downloads"),
    join(app.getPath("userData"), "browser-state.json"),
    {
      pagePreload: join(distDir, "browser-page.cjs"),
    },
  );
  return host;
}

function isDestroyed(value: object & { isDestroyed?: () => boolean }): boolean {
  return value.isDestroyed?.() === true;
}

function run(effect: Effect.Effect<unknown, unknown>): void {
  void Effect.runPromise(effect as Effect.Effect<unknown>).catch((error) => {
    console.warn("[browser] operation failed:", error);
  });
}

function boundsFor(window: BrowserWindow): { x: number; y: number; width: number; height: number } {
  const { width, height } = window.getContentBounds();
  return { x: 0, y: STRIP_HEIGHT, width, height: Math.max(height - STRIP_HEIGHT, 0) };
}

function pushState(window: BrowserWindow): void {
  if (!host || window.isDestroyed()) return;
  window.webContents.send("rb:changed", JSON.parse(JSON.stringify(host.getDisplayState())));
}

function attachChrome(window: BrowserWindow): void {
  if (!host) return;
  host.setPictureInPictureWindow(window, { shortcuts: true });
  run(host.setVisible({ visible: true, target: "picture-in-picture", bounds: boundsFor(window) }));
  const sendBounds = () => {
    if (!host || window.isDestroyed()) return;
    run(
      host.setVisible({ visible: true, target: "picture-in-picture", bounds: boundsFor(window) }),
    );
  };
  window.on("resize", sendBounds);
  window.on("move", sendBounds);
  window.on("closed", () => {
    if (chromeWindow === window) chromeWindow = null;
    if (!host) return;
    host.setPictureInPictureWindow(null);
    run(host.setVisible({ visible: false }));
  });
  const unsubscribe = host.onChanged(() => pushState(window));
  window.on("closed", unsubscribe);
  window.webContents.once("did-finish-load", () => pushState(window));
}

/** Debug hook: RAKAZO_BROWSER_AUTOPEN=1 opens the browser shortly after launch. */
export function maybeAutoOpenBrowser(): void {
  if (process.env.RAKAZO_BROWSER_AUTOPEN !== "1") return;
  setTimeout(() => {
    try {
      openBrowserWindow();
      run(ensureHost().open(HOME_URL));
    } catch (error) {
      console.warn("[browser] auto-open failed:", error);
    }
  }, 5_000).unref();
}

export function openBrowserWindow(): void {
  let window = chromeWindow;
  if (window && !window.isDestroyed()) {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    return;
  }
  const currentHost = ensureHost();
  void currentHost;
  window = new BrowserWindow({
    width: 1200,
    height: 840,
    minWidth: 720,
    minHeight: 480,
    show: false,
    title: "Rakazo Browser",
    backgroundColor: "#111415",
    webPreferences: {
      preload: join(distDir, "browser-chrome-preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  chromeWindow = window;
  window.webContents.setWindowOpenHandler(({ url }) => {
    // New-window requests from the chrome page itself (not the tab views) go to a tab.
    void currentHost;
    const target = url === "about:blank" || url.startsWith("file:") ? HOME_URL : url;
    run(currentHost.open(target));
    return { action: "deny" };
  });
  attachChrome(window);
  void window.loadFile(join(distDir, "browser-chrome.html"));
  window.once("ready-to-show", () => window?.show());
}

function chromeSenderIsValid(event: Electron.IpcMainInvokeEvent): boolean {
  return (
    chromeWindow !== null &&
    !chromeWindow.isDestroyed() &&
    chromeWindow.webContents.id === event.sender.id
  );
}

/** Registers the raw `rb:*` IPC surface used by the chrome page. Idempotent. */
export function registerBrowserIpc(): void {
  const handle = (channel: string, listener: (payload: unknown) => unknown) => {
    ipcMain.removeHandler(`rb:${channel}`);
    ipcMain.handle(`rb:${channel}`, (event, payload: unknown) => {
      if (!chromeSenderIsValid(event))
        throw new Error("Rejected browser IPC outside the browser window.");
      const result = listener(payload);
      if (Effect.isEffect(result)) {
        run(result as Effect.Effect<unknown, unknown>);
        return;
      }
      return result;
    });
  };

  handle("display", () =>
    host ? JSON.parse(JSON.stringify(host.getDisplayState())) : { tabs: [], activeTabId: null },
  );
  handle("open", (payload) => {
    const url =
      typeof (payload as { url?: unknown })?.url === "string" &&
      (payload as { url: string }).url.trim() !== ""
        ? (payload as { url: string }).url.trim()
        : HOME_URL;
    return ensureHost().open(url);
  });
  handle("activate", (payload) => ensureHost().activate((payload as { tabId: string }).tabId));
  handle("close", (payload) => ensureHost().close((payload as { tabId: string }).tabId));
  handle("navigate", (payload) =>
    ensureHost().navigate(
      (payload as { tabId: string }).tabId,
      (payload as { direction: "back" | "forward" }).direction,
    ),
  );
  handle("reload", (payload) => ensureHost().reload((payload as { tabId: string }).tabId));
  handle("setUrl", (payload) =>
    ensureHost().loadUrl((payload as { tabId: string }).tabId, (payload as { url: string }).url),
  );
  handle("setVisible", (payload) => {
    const { visible, bounds } = payload as {
      visible: boolean;
      bounds?: { x: number; y: number; width: number; height: number };
    };
    const target = chromeWindow && !chromeWindow.isDestroyed() ? "picture-in-picture" : "main";
    return ensureHost().setVisible({ visible, target, ...(bounds ? { bounds } : {}) });
  });
}

/**
 * Executes one agent tool call against the built-in browser (device-gateway
 * `browserTool` requests). Opens the chrome window so the person can watch the
 * agent browse, and converts failures into an in-band result so the reason
 * survives the frame round trip.
 */
export async function handleAgentToolCall(call: HostBrowserToolCall): Promise<DynamicToolResult> {
  const params: DynamicToolCallParams = {
    threadId: call.threadId,
    turnId: call.turnId,
    callId: call.callId,
    namespace: "openbot_browser",
    tool: call.tool,
    arguments: call.arguments,
  };
  try {
    const host = ensureHost();
    if (!chromeWindow || chromeWindow.isDestroyed()) openBrowserWindow();
    const result = await Effect.runPromise(
      host.handleDynamicTool(params, {}) as Effect.Effect<DynamicToolResult, unknown>,
    );
    return JSON.parse(JSON.stringify(result)) as DynamicToolResult;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`[browser] agent tool ${call.tool} failed:`, reason);
    return {
      success: false,
      contentItems: [{ type: "inputText", text: reason }],
    };
  }
}
