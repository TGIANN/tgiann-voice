import { cache, fromServer, onServerEvent, provideExport } from "lib/client";
import { EVENTS } from "common";
import { toChannel } from "common/channel";
import { CUSTOM_MODE } from "common/proximity";
import { isTokoKey, TOKO, tokoValue } from "common/toko";
import { radioAnim } from "./anim";
import { isServerId } from "./members";
import { phone } from "./phone";
import { radio } from "./radio";
import { proximityBag, state } from "./state";

/**
 * TokoVoip's client contract (`exports.tokovoip_script` / `tokovoip` / `toko-voip` and its events), on top of the
 * frequencies and calls of tgiann-voice. TokoVoip has one list of channels: a channel up to 100 or joined with
 * `radio = true` is a radio frequency (every joined one is heard, the last joined is talked on), any other is a call.
 * Player data: the built-in keys are read from tgiann-voice, other keys are kept here or, when shared, in the
 * player's state bag (`toko:<key>`, written by the server).
 */

/**
 * Player data kept on this client, by `serverId|key`: data not shared, and this client's own shared writes until the
 * server's copy arrives (a refused write stays here).
 */
const local = new Map<string, unknown>();
/** State bag handlers that drop a kept own shared write once the bag's value changes, by `serverId|key`. */
const watched = new Map<string, number>();

function keepUntilShared(serverId: number, key: string, value: unknown): void {
  const entry = `${serverId}|${key}`;
  local.set(entry, value);
  if (watched.has(entry)) return;
  const cookie = AddStateBagChangeHandler(
    TOKO.bag + key,
    `player:${serverId}`,
    () => {
      local.delete(entry);
      RemoveStateBagChangeHandler(cookie);
      watched.delete(entry);
    },
  );
  watched.set(entry, cookie);
}

function toko(name: string, fn: (...args: never[]) => unknown): void {
  for (const resource of TOKO.resources) provideExport(resource, name, fn);
}

const isRadio = (channel: number, asRadio: unknown) =>
  asRadio === true || asRadio === 1 || channel <= TOKO.radioMax;

/** Removes of channels this client does not hear, sent once per tick: the server knows joins still on the way. */
const removes = new Set<number>();
let removesQueued = false;

function sendRemoves(): void {
  removesQueued = false;
  const list: number[] = [];
  for (const channel of removes) {
    if (list.length === TOKO.maxRemoves) break;
    removes.delete(channel);
    list.push(channel);
  }
  emitNet(TOKO.removes, list);
  if (removes.size > 0) queueRemoves();
}

function queueRemoves(): void {
  if (removesQueued) return;
  removesQueued = true;
  setTimeout(sendRemoves, 0);
}

function addPlayerToRadio(channel: unknown, asRadio?: unknown): void {
  const id = toChannel(channel);
  if (id === null || id === 0) return;
  removes.delete(id); // the last ask wins
  if (isRadio(id, asRadio)) radio.listen(id, true, true);
  else phone.setChannel(id);
}

function removePlayerFromRadio(channel: unknown): void {
  const id = toChannel(channel);
  if (id === null || id === 0) return;
  // a heard frequency leaves through the paced batch; anything else goes in this tick's list, after the requests
  // already sent, and the server leaves the frequency or hangs up the call only when the player is in it (a join not
  // sent yet is dropped here, it never reaches the server)
  if (state.radios.has(id)) return radio.listen(id, false);
  radio.cancel(id);
  removes.add(id);
  queueRemoves();
}

const isPlayerInChannel = (channel: unknown): boolean => {
  const id = toChannel(channel);
  return id !== null && (state.radios.has(id) || state.callChannel === id);
};

/** TokoVoip's radio volume is a TeamSpeak gain in dB (0 full, below 0 quieter): 100 at 0 dB, 50 at -6 dB. */
function setRadioVolume(db: unknown): void {
  if (typeof db !== "number" || !Number.isFinite(db)) return;
  state.prefs.radio = Math.round(
    Math.min(100, Math.max(0, 100 * 10 ** (db / 20))),
  );
  state.savePrefs();
}

/** TokoVoip's proximity mode: 1 normal (the default range), 2 whisper (a shorter one), 3 shout (a longer one). */
function modeOf(serverId: number): number {
  const proximity = proximityBag.get(serverId);
  if (!proximity || proximity.mode === CUSTOM_MODE) return 1;
  const normal = state.settings.defaultMode;
  return proximity.index < normal ? 2 : proximity.index > normal ? 3 : 1;
}

/** Sets the own range from a TokoVoip mode: the default range, the one below it or the one above it. */
function setMode(mode: unknown): void {
  const normal = state.settings.defaultMode;
  const index =
    mode === 2
      ? Math.max(1, normal - 1)
      : mode === 3
        ? Math.min(state.settings.modes.length, normal + 1)
        : normal;
  emitNet(EVENTS.setMode, index);
}

function radioTalking(serverId: number): boolean {
  if (serverId === cache.serverId) return state.radioPressed;
  for (const members of state.radios.values())
    if (members.get(serverId) === true) return true;
  return false;
}

function getPlayerData(serverId: unknown, key: unknown): unknown {
  if (!isServerId(serverId) || typeof key !== "string") return undefined;
  switch (key) {
    case "voip:talking": {
      const player = GetPlayerFromServerId(serverId);
      return player !== -1 && NetworkIsPlayerTalking(player) ? 1 : 0;
    }
    case "voip:mode":
      return modeOf(serverId);
    case "radio:channel": {
      if (serverId === cache.serverId) return state.radioChannel || -1;
      const channel: unknown = Player(serverId).state[TOKO.radioBag];
      return typeof channel === "number" && channel > 0 ? channel : -1;
    }
    case "radio:talking":
      return radioTalking(serverId);
    case "voip:pluginStatus":
      // TokoVoip's "connected and in the right channel": there is no TeamSpeak plugin to wait for
      return 3;
    default: {
      const entry = `${serverId}|${key}`;
      if (local.has(entry)) return local.get(entry) ?? undefined;
      // the server writes `[value]` (false once removed); a player may write anything to their own bag, so the same
      // limits apply when read
      const stored: unknown = Player(serverId).state[TOKO.bag + key];
      return Array.isArray(stored) ? tokoValue(stored[0])?.value : undefined;
    }
  }
}

function setPlayerData(
  serverId: unknown,
  key: unknown,
  data: unknown,
  shared?: unknown,
): void {
  if (!isServerId(serverId) || typeof key !== "string") return;
  const own = serverId === cache.serverId;
  // the built-in keys scripts set: the talked-on channel and the range mode
  if (own && key === "radio:channel") {
    const channel = toChannel(data);
    if (channel !== null && state.radios.has(channel)) radio.setActive(channel);
    return;
  }
  if (own && key === "voip:mode") return setMode(data);
  // the same limits as the server's, so a refused write is never sent
  const value = isTokoKey(key) ? tokoValue(data) : null;
  if (!value) return;
  if (shared === true && own) {
    emitNet(TOKO.setData, serverId, key, value.value, true);
    return keepUntilShared(serverId, key, value.value);
  }
  if (value.json === "null") local.delete(`${serverId}|${key}`);
  else local.set(`${serverId}|${key}`, value.value);
}

function setTokoProperty(key: unknown, value: unknown): void {
  if (key === "radioEnabled") state.radioEnabled = value === true;
  else if (key === "radioAnim") radioAnim.setDisabled(value !== true);
}

toko("addPlayerToRadio", addPlayerToRadio);
toko("removePlayerFromRadio", removePlayerFromRadio);
toko("isPlayerInChannel", isPlayerInChannel);
toko("setRadioVolume", setRadioVolume);
toko("getPlayerData", getPlayerData);
toko("setPlayerData", setPlayerData);
// shared data lives in state bags, which stay in sync on their own
toko("refreshAllPlayerData", () => undefined);
toko("SetTokoProperty", setTokoProperty);

/** An event TokoVoip listens to, from another client script or from the server. */
function tokoEvent(name: string, fn: (...args: unknown[]) => void): void {
  on(name, (...args: unknown[]) => {
    if (!fromServer()) fn(...args);
  });
  onServerEvent(name, { args: (raw) => raw }, fn);
}

tokoEvent("TokoVoip:addPlayerToRadio", (channel, asRadio) =>
  addPlayerToRadio(channel, asRadio),
);
tokoEvent("TokoVoip:removePlayerFromRadio", (channel) =>
  removePlayerFromRadio(channel),
);
tokoEvent("TokoVoip:setRadioVolume", (db) => setRadioVolume(db));
tokoEvent(TOKO.setData, (id, key, data, shared) =>
  setPlayerData(id, key, data, shared),
);
