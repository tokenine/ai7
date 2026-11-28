/**
 * Tool names for the owner's built-in desktop browser (the vendored PurpleBot
 * browser in the desktop app, reached over the device gateway). Kept free of
 * Node imports: the web approval-card fixture loads gate code in the browser.
 */
export const USER_BROWSER_TOOLS: ReadonlySet<string> = new Set([
  "user_browser_open",
  "user_browser_list_tabs",
  "user_browser_status",
  "user_browser_snapshot",
  "user_browser_navigate",
  "user_browser_click",
  "user_browser_type",
  "user_browser_press",
  "user_browser_scroll",
  "user_browser_select_option",
  "user_browser_set_checked",
  "user_browser_wait_for",
  "user_browser_evaluate",
  "user_browser_screenshot",
  "user_browser_run_script",
  "user_browser_close_tab",
]);
/** The tool whose approval effects stand for the whole browser family. */
export const USER_BROWSER_APPROVAL_TOOL = "user_browser_open";
