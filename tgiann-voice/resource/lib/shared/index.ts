/**
 * Helpers usable on client and server, no FiveM natives. Taken from @aicore8/lib (GPL-3.0, TGIANN) and cut down to
 * what tgiann-voice uses, so the resource runs without ai-core.
 */

import { isRecord } from "./record";

export { sleep, waitFor } from "./wait";
export { bool, int, num, record, str } from "./read";
export {
  decideAccess,
  isPublic,
  readAccess,
  type AccessRule,
} from "./access";
export { readRecords, type RecordReader } from "./records";

export { isRecord };

/** `{0}` placeholders of a text filled from `args` (a missing argument keeps its placeholder). */
export function formatText(
  template: string,
  args: ReadonlyArray<string | number>,
): string {
  return template.replace(/\{(\d+)\}/g, (match, index: string) => {
    const value = args[Number(index)];
    return value === undefined ? match : String(value);
  });
}

/** Client text made safe for the server console: one line, no control characters, no `^n` colour codes. */
export function logSafe(text: string, max: number): string {
  return text
    .replace(/\r?\n/g, " | ")
    // oxlint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\^\d/g, "")
    .slice(0, max);
}

/**
 * JSON-like text of an untrusted value cut at `max` characters, built without serializing the rest (a hostile
 * payload can be megabytes): for log lines. Deeper than 4 levels shows as `[...]` / `{...}`.
 */
export function previewJson(value: unknown, max: number): string {
  let out = "";
  const walk = (v: unknown, depth: number): void => {
    if (out.length >= max) return;
    if (typeof v === "string") {
      out += JSON.stringify(v.length > max ? v.slice(0, max) : v);
      return;
    }
    if (v === null || typeof v !== "object") {
      out += String(v);
      return;
    }
    if (depth > 4) {
      out += Array.isArray(v) ? "[...]" : "{...}";
      return;
    }
    if (Array.isArray(v)) {
      out += "[";
      for (let i = 0; i < v.length && out.length < max; i++) {
        if (i > 0) out += ",";
        walk(v[i], depth + 1);
      }
      out += "]";
      return;
    }
    out += "{";
    let first = true;
    for (const key in v) {
      if (out.length >= max) break;
      if (!first) out += ",";
      first = false;
      out += `${JSON.stringify(key.slice(0, 50))}:`;
      walk((v as Record<string, unknown>)[key], depth + 1);
    }
    out += "}";
  };
  walk(value, 0);
  return out.slice(0, max);
}

/** One parsed value as an `args` result: `[value]`, or null to refuse the call. */
export const asArgs = <T>(value: T | null): [T] | null =>
  value === null ? null : [value];

export interface Logger {
  info(message: string, ...details: unknown[]): void;
  warn(message: string, ...details: unknown[]): void;
  error(message: string, ...details: unknown[]): void;
}

/** Console output prefixed with the resource name, so server logs show where a line came from. */
export function createLogger(resource: string): Logger {
  const prefix = `[${resource}]`;
  return {
    info: (message, ...details) =>
      console.log(`${prefix} ${message}`, ...details),
    warn: (message, ...details) =>
      console.warn(`${prefix} ^3${message}^7`, ...details),
    error: (message, ...details) =>
      console.error(`${prefix} ^1${message}^7`, ...details),
  };
}
