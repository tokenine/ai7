/**
 * PurpleBot built-in browser, vendored for the rakazo desktop app
 * (user-facing browsing only — the agent tool surface is intentionally not
 * wired here; see the branch README for the seam list).
 *
 * Provenance: copied from the PurpleBot fork of OpenBot (PolyForm
 * Noncommercial 1.0.0). The files under src/ are byte-identical to upstream
 * where possible; @openbot/* imports are resolved via tsconfig paths onto the
 * vendored contracts subset and the support stubs in this package.
 */
export { BrowserHost } from "./backend/browser-host.js";
export { type BrowserPageIdentity, browserPageIdentity } from "./backend/browser-identity.js";
export type {
  DynamicToolCallParams,
  DynamicToolResult,
} from "./backend/protocol.js";
