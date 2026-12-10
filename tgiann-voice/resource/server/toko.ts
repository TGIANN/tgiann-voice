import { onClientEvent } from "lib/server";
import { createLogger } from "lib/shared";
import { ResourceName } from "common";
import { toChannel } from "common/channel";
import { TOKO } from "common/toko";
import { checks } from "./checks";
import { lacksRadio, noteRadioJoin } from "./radioItem";
import { groups, players } from "./state";

/**
 * TokoVoip's server events, for scripts written for it. TokoVoip has one list of channels: up to 100 (or joined with
 * `radio = true`) a radio frequency, above that a call. From a server script (`TriggerEvent`) they act on the player
 * given; from a client only on that client, with the same checks as tgiann-voice's own requests. Shared player data
 * (`Tokovoip:setPlayerData`) goes in the player's state bag `toko:<key>`, so every client reads it like TokoVoip's.
 */

const log = createLogger(ResourceName);
const RADIO_MAX = 100;

const isRadio = (channel: number, asRadio: unknown) =>
  asRadio === true || channel <= RADIO_MAX;

const playerArg = (value: unknown): number | null => {
  const id = Number(value);
  return Number.isInteger(id) && players.get(id) ? id : null;
};

/** `trusted`: a server script asked, so the radio item and call checks are its business. */
function add(
  source: number,
  channel: number,
  asRadio: unknown,
  trusted: boolean,
): void {
  if (!isRadio(channel, asRadio)) {
    if (trusted || checks.canClientJoinCall(source, channel))
      return groups.setCall(source, channel, true);
    return log.warn(`player ${source} asked to join call ${channel}: refused`);
  }
  if (!trusted && lacksRadio(source)) return;
  if (!groups.listen(source, channel, true)) return;
  if (!trusted) noteRadioJoin(source, channel);
  groups.setActive(source, channel);
}

function remove(source: number, channel: number): void {
  if (players.get(source)?.call === channel)
    return groups.setCall(source, 0, true);
  groups.listen(source, channel, false);
}

function removeAll(source: number): void {
  groups.setRadio(source, 0);
  if (players.get(source)?.call) groups.setCall(source, 0, true);
}

/** Shared data: a short key and a small JSON value. */
function setData(source: number, key: unknown, data: unknown, shared: unknown) {
  if (typeof key !== "string" || key.length === 0 || key.length > TOKO.maxKey)
    return;
  if (data !== undefined && JSON.stringify(data).length > TOKO.maxData) return;
  if (shared === true)
    Player(source).state.set(TOKO.bag + key, data ?? null, true);
  else emitNet(TOKO.setData, source, source, key, data);
}

/** A server script's call: `source` is not a player then. */
const fromServer = (): boolean => !(Number(globalThis.source) > 0);

on("TokoVoip:addPlayerToRadio", (channel: unknown, id: unknown, r: unknown) => {
  const target = playerArg(id);
  const ch = toChannel(channel);
  if (fromServer() && target !== null && ch) add(target, ch, r, true);
});
on("TokoVoip:removePlayerFromRadio", (channel: unknown, id: unknown) => {
  const target = playerArg(id);
  const ch = toChannel(channel);
  if (fromServer() && target !== null && ch) remove(target, ch);
});
on("TokoVoip:removePlayerFromAllRadio", (id: unknown) => {
  const target = playerArg(id);
  if (fromServer() && target !== null) removeAll(target);
});
on(
  TOKO.setData,
  (id: unknown, key: unknown, data: unknown, shared: unknown) => {
    const target = playerArg(id);
    if (fromServer() && target !== null) setData(target, key, data, shared);
  },
);

// The same events from a client: only for itself (an id, when given, must be its own).
const RATE = { count: 2, windowMs: 1000 };
const ownId = (source: number, id: unknown) =>
  id === undefined || id === null || Number(id) === source;
onClientEvent(
  "TokoVoip:addPlayerToRadio",
  { args: ([c, id, r]) => [toChannel(c), id, r] as const, rate: RATE },
  (source, ch, id, asRadio) => {
    if (ch && ownId(source, id)) add(source, ch, asRadio, false);
  },
);
onClientEvent(
  "TokoVoip:removePlayerFromRadio",
  { args: ([c, id]) => [toChannel(c), id] as const, rate: RATE },
  (source, ch, id) => {
    if (ch && ownId(source, id)) remove(source, ch);
  },
);
onClientEvent(
  "TokoVoip:removePlayerFromAllRadio",
  (source) => removeAll(source),
  { rate: RATE },
);
onClientEvent(
  TOKO.setData,
  {
    args: ([id, key, data, shared]) => [id, key, data, shared] as const,
    rate: { count: 10, windowMs: 1000 },
  },
  (source, id, key, data, shared) => {
    if (Number(id) === source) setData(source, key, data, shared);
  },
);
