# @rakazo/desktop-browser

PurpleBot-style built-in browser for the rakazo desktop app — user-facing
browsing (tabs, per-tab sessions, anti-bot page preload, screencast-ready CDP
engine) vendored from the **PurpleBot** fork of **OpenBot**
(`nightly-labs/openbot`, branch `selfhost` of `tokenine/purplebot`).

## License

The vendored code is **PolyForm Noncommercial 1.0.0** (see the upstream
LICENSE/NOTICE in the PurpleBot repo) — *not* Apache-2.0 like the rest of the
workspace. Noncommercial use only; commercial deployments need a license from
the upstream rights holder.

## What was ported (phase 0, user-facing only)

- `src/backend/browser-*.ts` — tab host, CDP engine, profiles plumbing seams,
  navigation, challenge/consent handlers (~17k LOC, byte-identical where
  possible).
- `src/contracts/` — the browser-scope subset of `@openbot/contracts` +
  a minimal `ipc.ts` barrel (the real upstream barrel re-exports the whole IPC
  graph; this one only re-exports vendored files). Type-checking maps
  `@openbot/contracts/*` here via `paths`.
- `src/preload/browser-page.ts` — per-tab anti-fingerprint preload, compiled
  to `browser-page.cjs` by the desktop build.
- Stubs under `src/support/` — `@openbot/logging` and `@openbot/i18n/source`
  stand-ins plus an extracted 36-key English message catalog.

## Intentionally NOT ported (yet)

- Agent tool surface (`browser-tools` glue, vault/attention integration) —
  rakazo agents run server-side; there is no desktop→server channel for them
  to drive this browser.
- Named browser profiles/proxies + their SQLite stores
  (`browser-profiles/browser-proxy-store.ts` is a types-only stub; the real
  store needs PurpleBot's database layer).
- Remote viewing (team protocol gateway, mobile) and the Chrome extension hub.

## Desktop wiring

`apps/desktop/src/main/browser/browser-service.ts` owns the instance:
`new BrowserHost(mainWindow, downloads, userData/browser-state.json,
{ pagePreload })` — every seam callback keeps its upstream default. The chrome
window registers itself via `setPictureInPictureWindow` and switches the
display target to `"picture-in-picture"`, which makes the host mount the
active tab's WebContentsView under the HTML tab strip
(`browser-chrome.html`, raw `rb:*` IPC via its own preload).

Menu: **View → Open Browser** (Cmd/Ctrl+Alt+B). Dev helpers:
`RAKAZO_BROWSER_AUTOPEN=1` opens the browser on launch;
`RAKAZO_DEV_USERDATA=<dir>` isolates userData so `electron .` can run beside
an installed Rakazo (copy the real userData and delete the copied
`Singl*` files first).
