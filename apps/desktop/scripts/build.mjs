import path from "node:path";
import { build } from "esbuild";
import { desktopLocaleCatalogFiles, emitDesktopLocaleCatalogs } from "./locale-catalogs.ts";

const root = path.resolve(import.meta.dirname, "..");

// Zod's main barrel re-exports all validation locales; the desktop main process only uses English.
const zodEnglishLocaleOnly = {
  name: "zod-english-locale-only",
  setup(pluginBuild) {
    pluginBuild.onLoad({ filter: /[\\/]zod[\\/]v4[\\/]locales[\\/]index\.(?:js|cjs)$/ }, () => ({
      contents: 'export { default as en } from "./en.js";\n',
      loader: "js",
    }));
  },
};

const localeTags = await emitDesktopLocaleCatalogs(path.join(root, "dist", "locales"));

// The vendored built-in browser (packages/desktop-browser) keeps its original
// @openbot/* imports; alias them onto the vendored copies inside the package.
const browserPackage = path.join(root, "..", "..", "packages", "desktop-browser");
const browserAliases = {
  "@openbot/contracts": path.join(browserPackage, "src", "contracts"),
  "@openbot/logging": path.join(browserPackage, "src", "support", "logging.ts"),
  "@openbot/i18n/source": path.join(browserPackage, "src", "support", "i18n.ts"),
};

const result = await build({
  absWorkingDir: root,
  entryPoints: ["src/main/main.ts"],
  outfile: path.join(root, "dist", "main.js"),
  bundle: true,
  charset: "utf8",
  platform: "node",
  format: "esm",
  target: "node24",
  sourcemap: true,
  metafile: true,
  plugins: [zodEnglishLocaleOnly, desktopLocaleCatalogFiles(localeTags)],
  banner: {
    js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
  },
  alias: browserAliases,
  // quickjs loads its .wasm via import.meta.url inside its own package — keep
  // it out of the bundle (declared as direct dependencies for resolution).
  external: [
    "electron",
    "electron-updater",
    "koffi",
    "@sentry/electron",
    "quickjs-emscripten-core",
    "@jitl/quickjs-wasmfile-release-sync",
  ],
  // Only the release workflow's builds report errors; local and agent builds never do.
  define: {
    "process.env.RAKAZO_DESKTOP_RELEASE": JSON.stringify(process.env.RAKAZO_DESKTOP_RELEASE ?? ""),
    // Self-hosted builds associated with their own passkey domain (see src/main/auth/passkeys.ts).
    "process.env.RAKAZO_PASSKEY_RP_ID": JSON.stringify(process.env.RAKAZO_PASSKEY_RP_ID ?? ""),
  },
});

const leakedCatalogs = Object.keys(result.metafile.inputs).filter(
  (file) => file.includes("src/main/locales/") || file.endsWith("src/main/locale-catalogs.ts"),
);
if (leakedCatalogs.length > 0) {
  throw new Error(`desktop main.js includes locale catalogs:\n${leakedCatalogs.join("\n")}`);
}

// An installed page app's main process: launch.ts loads it instead of main.js inside such an app.
await build({
  absWorkingDir: root,
  entryPoints: ["src/main/page-app.ts"],
  outfile: path.join(root, "dist", "page-app.js"),
  bundle: true,
  charset: "utf8",
  platform: "node",
  format: "esm",
  target: "node24",
  sourcemap: true,
  plugins: [zodEnglishLocaleOnly, desktopLocaleCatalogFiles(localeTags)],
  banner: {
    js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
  },
  external: ["electron", "electron-updater", "koffi", "@sentry/electron"],
  define: {
    "process.env.RAKAZO_DESKTOP_RELEASE": JSON.stringify(process.env.RAKAZO_DESKTOP_RELEASE ?? ""),
  },
});

// The entry Electron starts: turns on the compile cache, then loads the bundle above.
await build({
  absWorkingDir: root,
  entryPoints: ["src/main/launch.ts"],
  outfile: path.join(root, "dist", "launch.js"),
  platform: "node",
  format: "esm",
  target: "node24",
});

// Built-in browser assets: the per-tab page preload from the vendored package
// and the chrome window's own preload + page.
for (const [entry, outfile] of [
  [
    path.join(browserPackage, "src", "preload", "browser-page.ts"),
    path.join(root, "dist", "browser-page.cjs"),
  ],
  [
    "src/main/browser/browser-chrome-preload.ts",
    path.join(root, "dist", "browser-chrome-preload.cjs"),
  ],
]) {
  await build({
    absWorkingDir: root,
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node24",
    external: ["electron"],
  });
}
await import("node:fs").then((fs) =>
  fs.cpSync(
    path.join(root, "src", "main", "browser", "browser-chrome.html"),
    path.join(root, "dist", "browser-chrome.html"),
  ),
);
