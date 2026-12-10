import { KEYS } from "./voice";

/** TokoVoip names: the resources it is known by, its events and where its player data lives. */
export const TOKO = {
  resources: ["tokovoip_script", "tokovoip", "toko-voip"],
  /** The server's player data event (`Tokovoip:setPlayerData`), also sent by clients for their own shared data. */
  setData: "Tokovoip:setPlayerData",
  /** State bag prefix of shared player data. */
  bag: "toko:",
  radioBag: KEYS.radioChannel,
  /** A channel up to this (or joined with `radio = true`) is a radio frequency, a higher one a call. */
  radioMax: 100,
  /** client -> server: removes of channels the client does not hear, one list per tick (the server decides). */
  removes: "tgiann-voice:tokoRemoves",
  /** Most channels in one `removes` list; more go in the next tick. */
  maxRemoves: 100,
  /** Longest key, largest value (UTF-8 bytes of its JSON) and most keys of a player's shared data. */
  maxKey: 64,
  maxData: 256,
  maxKeys: 32,
} as const;

/** Player data keys tgiann-voice answers itself: never stored. */
export const TOKO_BUILT_IN = new Set([
  "voip:mode",
  "voip:talking",
  "voip:pluginStatus",
  "radio:channel",
  "radio:talking",
]);

/** A key scripts may store data under. */
export const isTokoKey = (key: unknown): key is string =>
  typeof key === "string" &&
  key.length > 0 &&
  key.length <= TOKO.maxKey &&
  !TOKO_BUILT_IN.has(key);

function utf8Bytes(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code < 0xdc00) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

/**
 * A value as plain JSON data (functions and other non-data dropped, `undefined` as null) with its JSON text, or null
 * when it has no JSON form or is larger than `TOKO.maxData`.
 */
export function tokoValue(
  data: unknown,
): { json: string; value: unknown } | null {
  let json: string;
  try {
    json = JSON.stringify(data ?? null) ?? "null";
  } catch {
    // a BigInt or another value JSON has no form for
    return null;
  }
  if (utf8Bytes(json) > TOKO.maxData) return null;
  return { json, value: JSON.parse(json) as unknown };
}
