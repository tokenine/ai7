/**
 * Types-only stub of PurpleBot's browser proxy store. The SQLite-backed store
 * (named profiles/proxies management) is intentionally not ported in phase 0 —
 * the desktop wiring always returns `{ kind: "shared" }` for browser profiles
 * and no proxy connections. Port the real store together with the database
 * layer when named profiles land.
 */
import type { BrowserProxyScheme } from "@openbot/contracts/ipc";

export interface BrowserProxyAddressRecord {
  kind: "address";
  id: string;
  scheme: BrowserProxyScheme;
  host: string;
  port: number;
  username: string | null;
  hasPassword: boolean;
}

export interface BrowserProxyComputerRecord {
  kind: "computer";
  id: string;
  memberId: string;
}

export type BrowserProxyRecord = BrowserProxyAddressRecord | BrowserProxyComputerRecord;

export type BrowserProxyConnection =
  | {
      kind: "address";
      proxyId: string;
      scheme: BrowserProxyScheme;
      host: string;
      port: number;
      username: string | null;
      password: string | null;
    }
  | { kind: "computer"; proxyId: string; memberId: string };

export interface BrowserProxyRow {
  scheme: BrowserProxyScheme;
  host: string;
  port: number;
  username: string | null;
  password: Uint8Array | null;
}
