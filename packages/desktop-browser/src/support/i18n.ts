/**
 * Minimal stand-in for @openbot/i18n/source — the vendored browser backend only
 * uses `sourceText(key, params)` to build error strings. Translations come from
 * the extracted mini-catalog (en-messages.json); unknown keys fall back to the
 * key itself with interpolated params appended so nothing renders blank.
 */
import catalog from "./en-messages.json";

type Params = Record<string, string | number> | undefined;

const messages = catalog as Record<string, string>;

export function sourceText(key: string, params?: Params): string {
  const template = messages[key];
  if (template === undefined) {
    if (params === undefined) return key;
    const joined = Object.entries(params)
      .map(([name, value]) => `${name}=${String(value)}`)
      .join(", ");
    return `${key} (${joined})`;
  }
  if (params === undefined) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}
