import { isRecord } from "lib/shared";

/** The config both sides read: `data/settings.json` and `data/channels.json`, or a server override. */
export interface ConfigData {
  settings: Record<string, unknown>;
  /** Frequency spans by id. */
  channels: Record<string, Record<string, unknown>>;
}

/**
 * GlobalState prefixes of the config the server runs with: one key per setting (`tgiann-voice:setting:radioVolume`)
 * and one per frequency span (`tgiann-voice:channel:police`). All are set at start, then only the keys that change.
 */
export const SETTING_PREFIX = "tgiann-voice:setting:";
export const CHANNEL_PREFIX = "tgiann-voice:channel:";

function readJson(path: string): Record<string, unknown> {
  const raw = LoadResourceFile(GetCurrentResourceName(), path);
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};
    const { $schema: _schema, ...rest } = parsed;
    return rest;
  } catch (error) {
    console.error(
      `[${GetCurrentResourceName()}] ^1${path} is not valid JSON^7`,
      error,
    );
    return {};
  }
}

/** Only object rows count as frequency spans. */
export function readChannelRows(
  value: unknown,
): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  if (!isRecord(value)) return out;
  for (const [id, row] of Object.entries(value))
    if (isRecord(row)) out[id] = row;
  return out;
}

export function readConfigFiles(): ConfigData {
  return {
    settings: readJson("data/settings.json"),
    channels: readChannelRows(readJson("data/channels.json")),
  };
}

/** A setting's GlobalState value (each setting is checked by readSettings). */
export const parseSetting = (value: unknown): unknown => value;

/** A frequency span's GlobalState value. */
export const parseChannel = (
  value: unknown,
): Record<string, unknown> | undefined => (isRecord(value) ? value : undefined);
