/** A reader of one config record: the parsed value, or null to leave the record out. */
export type RecordReader<T> = (
  key: string,
  raw: Record<string, unknown>,
) => T | null;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** `{ key: record }` -> Map through a per-record reader (null or a non-object drops the record). */
export function readRecords<T>(
  raw: unknown,
  readOne: RecordReader<T>,
): Map<string, T> {
  const out = new Map<string, T>();
  if (!isObject(raw)) return out;
  for (const key in raw) {
    const value = raw[key];
    if (!isObject(value)) continue;
    const parsed = readOne(key, value);
    if (parsed !== null) out.set(key, parsed);
  }
  return out;
}
