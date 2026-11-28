/**
 * Minimal stand-in for @openbot/logging (vendored browser code only calls
 * createOpenBotLogger / redactText / toLogValue). Logs go to console with a
 * scope prefix; redaction is a pass-through — never log unsanitized user data
 * through this stub in production paths.
 */
export type LogValue =
  | string
  | number
  | boolean
  | bigint
  | null
  | undefined
  | LogValue[]
  | { [key: string]: LogValue };

export interface Logger {
  trace: (message: string, values?: unknown) => void;
  debug: (message: string, values?: unknown) => void;
  info: (message: string, values?: unknown) => void;
  warn: (message: string, values?: unknown) => void;
  error: (message: string, values?: unknown) => void;
  fatal: (message: string, values?: unknown) => void;
  getChildLogger: (prefix: string) => Logger;
}

const line = (scope: string, level: string, message: string, values?: unknown) => {
  const suffix = values === undefined ? "" : ` ${JSON.stringify(values)}`;
  return `[${level}] (${scope}) ${message}${suffix}`;
};

export function createOpenBotLogger(prefix: string): Logger {
  const emit =
    (level: string, write: (...args: unknown[]) => void) =>
    (message: string, values?: unknown) => {
      write(line(prefix, level, message, values));
    };
  const logger: Logger = {
    trace: emit("trace", console.debug),
    debug: emit("debug", console.debug),
    info: emit("info", console.info),
    warn: emit("warn", console.warn),
    error: emit("error", console.error),
    fatal: emit("fatal", console.error),
    getChildLogger: (child) => createOpenBotLogger(`${prefix}:${child}`),
  };
  return logger;
}

export function redactText(value: string): string {
  return value;
}

export function redactSecrets(value: string): string {
  return value;
}

export function toLogValue(value: unknown): LogValue {
  if (value instanceof Error) {
    return { name: value.name, message: value.message };
  }
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean" ||
    typeof value === "bigint" ||
    value === null ||
    value === undefined
  ) {
    return value;
  }
  try {
    return JSON.stringify(value) as string;
  } catch {
    return String(value);
  }
}
