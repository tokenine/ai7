/**
 * Model-facing definitions for the owner's built-in desktop browser tools.
 * Each tool forwards to the vendored browser host in the desktop app over the
 * device gateway; schemas mirror that host's own zod shapes (refs are valid
 * until the next navigation or snapshot). The secret/vault/takeover family is
 * intentionally absent — those need the desktop's attention UI.
 */
import type { ConnectorTool } from "@rakazo/adapter-kit";

const BROWSER_NOTE =
  "This is the owner's own built-in browser in their Rakazo desktop app. It is private and persistent: sign-ins and cookies survive between calls. Ask before sign-ins or purchases.";

function browserTool(
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[] = [],
  readOnly = false,
): ConnectorTool {
  return {
    name,
    description,
    inputSchema: { type: "object", properties, ...(required.length ? { required } : {}) },
    ...(readOnly ? { readOnly: true } : {}),
  };
}

const tabId = {
  tabId: {
    type: "string",
    minLength: 1,
    maxLength: 128,
    description: "Tab id from user_browser_open or user_browser_list_tabs.",
  },
};
const target = {
  target: {
    description:
      "Which element to act on. Prefer { kind: 'ref', ref, revision } from the latest snapshot; also accepts { kind: 'role', role, name?, exact?, nth? }, { kind: 'text', text, exact?, nth? }, { kind: 'css', selector, nth? } or { kind: 'point', x, y }.",
    oneOf: [
      {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["ref"] },
          ref: { type: "string" },
          revision: { type: "integer", minimum: 0 },
        },
        required: ["kind", "ref", "revision"],
      },
      {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["role"] },
          role: { type: "string" },
          name: { type: "string" },
          exact: { type: "boolean" },
          nth: { type: "integer", minimum: 0, maximum: 49 },
        },
        required: ["kind", "role"],
      },
      {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["text"] },
          text: { type: "string" },
          exact: { type: "boolean" },
          nth: { type: "integer", minimum: 0, maximum: 49 },
        },
        required: ["kind", "text"],
      },
      {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["css"] },
          selector: { type: "string", maxLength: 2000 },
          nth: { type: "integer", minimum: 0, maximum: 49 },
        },
        required: ["kind", "selector"],
      },
      {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["point"] },
          x: { type: "number" },
          y: { type: "number" },
        },
        required: ["kind", "x", "y"],
      },
    ],
  },
};
const timeoutMs = {
  timeoutMs: { type: "integer", minimum: 0, maximum: 30000, description: "Default 10000." },
};
const snapshotFlag = {
  snapshot: { type: "boolean", description: "true returns a fresh snapshot after the action." },
};
const actionResult = " Returns a status; pass snapshot: true for a snapshot.";

export const userBrowserTools: ConnectorTool[] = [
  browserTool(
    "user_browser_open",
    `Open a URL in a new tab of the owner's built-in browser and return the first page snapshot.${BROWSER_NOTE}`,
    { url: { type: "string", minLength: 1, maxLength: 8192 } },
    ["url"],
  ),
  browserTool(
    "user_browser_list_tabs",
    "List the browser's tabs with tabId, title and url.",
    {},
    [],
    true,
  ),
  browserTool(
    "user_browser_status",
    "Tabs, which tab the agent last drove, and recent browser errors.",
    {},
    [],
    true,
  ),
  browserTool(
    "user_browser_snapshot",
    "Read the page as semantic rows with element refs; refs are valid until the next navigation or snapshot. image: 'always' also returns a screenshot.",
    {
      ...tabId,
      query: { type: "string", maxLength: 200 },
      image: { type: "string", enum: ["auto", "always", "never"] },
    },
    ["tabId"],
    true,
  ),
  browserTool(
    "user_browser_navigate",
    "Navigate a tab to a URL, or go back/forward/reload, wait for the page to settle, and return a fresh snapshot.",
    {
      ...tabId,
      url: { type: "string", maxLength: 8192 },
      direction: { type: "string", enum: ["back", "forward", "reload"] },
      ...timeoutMs,
    },
    ["tabId"],
  ),
  browserTool(
    "user_browser_click",
    `Click one element (trusted input, real cursor).${actionResult}`,
    { ...tabId, ...target, ...timeoutMs, ...snapshotFlag },
    ["tabId", "target"],
  ),
  browserTool(
    "user_browser_type",
    `Type text into an element, or as raw keystrokes into the focused element when target is omitted. mode 'replace' clears first; submit presses Enter after.${actionResult}`,
    {
      ...tabId,
      ...target,
      text: { type: "string", maxLength: 50000 },
      mode: { type: "string", enum: ["replace", "append"] },
      submit: { type: "boolean" },
      ...timeoutMs,
      ...snapshotFlag,
    },
    ["tabId", "text"],
  ),
  browserTool(
    "user_browser_press",
    `Press a key or shortcut in a tab, e.g. Enter, Tab, Control+A.${actionResult}`,
    { ...tabId, key: { type: "string", maxLength: 100 }, ...target, ...timeoutMs, ...snapshotFlag },
    ["tabId", "key"],
  ),
  browserTool(
    "user_browser_scroll",
    `Scroll the page or an element by pixels.${actionResult}`,
    {
      ...tabId,
      ...target,
      deltaX: { type: "number" },
      deltaY: { type: "number" },
      ...timeoutMs,
      ...snapshotFlag,
    },
    ["tabId"],
  ),
  browserTool(
    "user_browser_select_option",
    `Select options of a native <select> by value or label.${actionResult}`,
    {
      ...tabId,
      ...target,
      values: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 100 },
      ...timeoutMs,
      ...snapshotFlag,
    },
    ["tabId", "target", "values"],
  ),
  browserTool(
    "user_browser_set_checked",
    `Set a checkbox or radio to checked or unchecked.${actionResult}`,
    { ...tabId, ...target, checked: { type: "boolean" }, ...timeoutMs, ...snapshotFlag },
    ["tabId", "target", "checked"],
  ),
  browserTool(
    "user_browser_wait_for",
    "Wait for a URL substring, text, an element target, or a load state, then return a fresh snapshot. state: load | domcontentloaded | dom-quiet.",
    {
      ...tabId,
      url: { type: "string", maxLength: 8192 },
      text: { type: "string" },
      ...target,
      state: { type: "string", enum: ["load", "domcontentloaded", "dom-quiet"] },
      ...timeoutMs,
    },
    ["tabId"],
  ),
  browserTool(
    "user_browser_evaluate",
    "Evaluate JavaScript in the page's own context and return its JSON value (max 64 KB).",
    {
      ...tabId,
      expression: { type: "string", maxLength: 64000 },
      awaitPromise: { type: "boolean" },
      ...timeoutMs,
    },
    ["tabId", "expression"],
  ),
  browserTool(
    "user_browser_screenshot",
    "Screenshot the visible page (or one element by ref). save: true returns the image so it can be attached for the person.",
    { ...tabId, ref: { type: "string" }, save: { type: "boolean" } },
    ["tabId"],
  ),
  browserTool(
    "user_browser_run_script",
    "Run a small sandboxed JS program that drives one tab step by step: helpers navigate(url), click(target), type(target, text), press(key), hover(target), scroll(deltaX, deltaY), selectOption(target, values), setChecked(target, checked), waitFor(options), evaluate(expression), snapshot(), sleep(ms). Max 200 steps, 20000 characters, 120 seconds. Prefer one script over many separate calls when the steps are known.",
    {
      ...tabId,
      script: { type: "string", maxLength: 20000 },
      finalSnapshot: { type: "boolean" },
      timeoutMs: { type: "integer", minimum: 0, maximum: 120000 },
    },
    ["tabId", "script"],
  ),
  browserTool("user_browser_close_tab", "Close a tab.", tabId, ["tabId"]),
];
