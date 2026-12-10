import { onClientEvent } from "lib/server";
import { RADIO_CHANGES } from "common";
import { toChannel } from "common/channel";
import { isTokoKey, TOKO, tokoValue } from "common/toko";
import { changeRadios, membership, requestCall } from "./clientRequests";
import { groups, players } from "./state";

/**
 * TokoVoip's server events, for scripts written for it. TokoVoip has one list of channels: up to 100 (or joined with
 * `radio = true`) a radio frequency, above that a call. From a server script (`TriggerEvent`) they act on the player
 * given; from a client only on that client, through the same requests (and budget) as tgiann-voice's own. Shared
 * player data (`Tokovoip:setPlayerData`) goes in the player's state bag `toko:<key>`, so every client reads it like
 * TokoVoip's.
 */

type Value = { json: string; value: unknown };

const isRadio = (channel: number, asRadio: unknown) =>
  asRadio === true || asRadio === 1 || channel <= TOKO.radioMax;

const playerArg = (value: unknown): number | null => {
  const id = Number(value);
  return Number.isInteger(id) && players.get(id) ? id : null;
};

/** A server script's join: the radio item and call checks are its business, the frequency access rules still apply. */
function addTrusted(source: number, channel: number, asRadio: unknown): void {
  if (!isRadio(channel, asRadio)) return groups.setCall(source, channel);
  if (!groups.listen(source, channel, true)) return;
  if (players.get(source)?.radio !== channel) groups.setActive(source, channel);
}

/** Leaves the frequency when the player hears it, else hangs up a call of that number. */
function remove(source: number, channel: number): void {
  const player = players.get(source);
  if (!player) return;
  if (player.radios.has(channel)) groups.listen(source, channel, false);
  else if (player.call === channel) groups.setCall(source, 0);
}

/** How many frequencies and calls a remove takes the player out of (what it costs from the shared budget). */
function removes(source: number, channel: number): number {
  const player = players.get(source);
  if (!player) return 0;
  if (channel !== 0)
    return player.radios.has(channel) || player.call === channel ? 1 : 0;
  return player.radios.size + (player.call ? 1 : 0);
}

function removeAll(source: number): void {
  groups.setRadio(source, 0);
  if (players.get(source)?.call) groups.setCall(source, 0);
}

/** Data keys in a player's bag; a removed key keeps its place (it holds false). */
function dataKeys(source: number): number {
  const keys: unknown = GetStateBagKeys(`player:${source}`);
  if (!Array.isArray(keys)) return 0;
  let count = 0;
  for (const key of keys)
    if (typeof key === "string" && key.startsWith(TOKO.bag)) count++;
  return count;
}

/**
 * Writes one key of a player's data. The bag is the only copy, each value wrapped as `[value]` so a stored false
 * stays data: an unchanged value is not sent again, a new key past `TOKO.maxKeys` is refused, a removed key becomes
 * false (a nil write is missed by clients out of scope) and keeps its place, so the bag never grows past the cap.
 */
function setData(
  source: number,
  key: string,
  data: Value,
  shared: boolean,
): void {
  if (!shared) return emitNet(TOKO.setData, source, source, key, data.value);
  const state = Player(source).state;
  const current: unknown = state[TOKO.bag + key];
  if (data.json === "null") {
    if (Array.isArray(current)) state.set(TOKO.bag + key, false, true);
    return;
  }
  if (Array.isArray(current) && JSON.stringify(current[0]) === data.json)
    return;
  // a key the bag does not have reads null here
  if (current == null && dataKeys(source) >= TOKO.maxKeys) return;
  state.set(TOKO.bag + key, [data.value], true);
}

const toData = (key: unknown, data: unknown): [string, Value] | null => {
  if (!isTokoKey(key)) return null;
  const value = tokoValue(data);
  return value ? [key, value] : null;
};

/** A server script's call: `source` is not a player then. */
const fromServer = (): boolean => !(Number(globalThis.source) > 0);

on("TokoVoip:addPlayerToRadio", (channel: unknown, id: unknown, r: unknown) => {
  if (!fromServer()) return;
  const target = playerArg(id);
  const ch = toChannel(channel);
  if (target !== null && ch) addTrusted(target, ch, r);
});
on("TokoVoip:removePlayerFromRadio", (channel: unknown, id: unknown) => {
  if (!fromServer()) return;
  const target = playerArg(id);
  const ch = toChannel(channel);
  if (target !== null && ch) remove(target, ch);
});
on("TokoVoip:removePlayerFromAllRadio", (id: unknown) => {
  if (!fromServer()) return;
  const target = playerArg(id);
  if (target !== null) removeAll(target);
});
on(
  TOKO.setData,
  (id: unknown, key: unknown, data: unknown, shared: unknown) => {
    if (!fromServer()) return;
    const target = playerArg(id);
    const parsed = target !== null ? toData(key, data) : null;
    if (target !== null && parsed)
      setData(target, parsed[0], parsed[1], shared === true);
  },
);

// The same events from a client: only for itself (an id, when given, must be its own).
// each input's own rate is as wide as the shared budget, which is the real limit
const rate = {
  count: 3 * RADIO_CHANGES.max,
  windowMs: 2 * RADIO_CHANGES.everyMs,
};
const ownId = (id: unknown, source: number) =>
  id === undefined || id === null || Number(id) === source;
/** Whether a join changes anything: a frequency not held or not talked on, a call not already in. */
function joins(source: number, channel: number, asRadio: unknown): number {
  const player = players.get(source);
  if (!player) return 0;
  if (isRadio(channel, asRadio))
    return player.radios.has(channel) && player.radio === channel ? 0 : 1;
  return player.call === channel ? 0 : 1;
}

const toRemoves = ([list]: readonly unknown[]): readonly [number[]] | null => {
  if (!Array.isArray(list) || list.length > TOKO.maxRemoves) return null;
  const channels = new Set<number>();
  for (const value of list) {
    const channel = toChannel(value);
    if (!channel) return null;
    channels.add(channel);
  }
  return [[...channels]];
};
onClientEvent(
  TOKO.removes,
  {
    args: toRemoves,
    rate: { count: 20, windowMs: 1000 },
    share: {
      rate: membership,
      cost: ([channels], source) =>
        channels.reduce((sum, channel) => sum + removes(source, channel), 0),
    },
  },
  (source, channels) => {
    for (const channel of channels) remove(source, channel);
  },
);
onClientEvent(
  "TokoVoip:addPlayerToRadio",
  {
    args: ([c, id, r]) => [toChannel(c), id, r] as const,
    rate,
    share: {
      rate: membership,
      cost: ([ch, , asRadio], source) => (ch ? joins(source, ch, asRadio) : 0),
    },
  },
  (source, ch, id, asRadio) => {
    if (!ch || !ownId(id, source)) return;
    if (isRadio(ch, asRadio)) changeRadios(source, [[ch, true]], ch);
    else requestCall(source, ch);
  },
);
onClientEvent(
  "TokoVoip:removePlayerFromRadio",
  {
    args: ([c, id]) => [toChannel(c), id] as const,
    rate,
    share: {
      rate: membership,
      cost: ([ch], source) => (ch ? removes(source, ch) : 0),
    },
  },
  (source, ch, id) => {
    if (ch && ownId(id, source)) remove(source, ch);
  },
);
onClientEvent(
  "TokoVoip:removePlayerFromAllRadio",
  {
    args: ([id]) => [id] as const,
    rate,
    share: { rate: membership, cost: (_, source) => removes(source, 0) },
  },
  (source, id) => {
    if (ownId(id, source)) removeAll(source);
  },
);
onClientEvent(
  TOKO.setData,
  {
    args: ([id, key, data, shared]) => {
      const parsed = toData(key, data);
      return parsed ? ([id, ...parsed, shared === true] as const) : null;
    },
    rate: { count: 5, windowMs: 1000 },
  },
  (source, id, key, data, shared) => {
    if (Number(id) === source) setData(source, key, data, shared);
  },
);
