import { cache, fromServer, onServerEvent, provideExport } from "lib/client";
import { toChannel } from "common/channel";
import { TOKO } from "common/toko";
import { radioAnim } from "./anim";
import { isServerId } from "./members";
import { phone } from "./phone";
import { radio } from "./radio";
import { proximityBag, state } from "./state";

/**
 * TokoVoip's client contract (`exports.tokovoip_script` / `tokovoip` / `toko-voip` and its events), on top of the
 * frequencies and calls of tgiann-voice. TokoVoip has one list of channels: a channel up to `radioClickMaxChannel`
 * (100) or joined with `radio = true` is a radio frequency (every joined one is heard, the last joined is talked on),
 * any other is a call. Player data: the built-in keys are read from tgiann-voice, other keys are kept here or, when
 * shared, in the player's state bag (`toko:<key>`, written by the server).
 */

let radioMax = 100;
/** Not shared player data, by `serverId|key`. */
const local = new Map<string, unknown>();

function toko(name: string, fn: (...args: never[]) => unknown): void {
  for (const resource of TOKO.resources) provideExport(resource, name, fn);
}

const isRadio = (channel: number, asRadio: unknown) =>
  asRadio === true || channel <= radioMax;

function addPlayerToRadio(channel: unknown, asRadio?: unknown): void {
  const id = toChannel(channel);
  if (id === null || id === 0) return;
  if (isRadio(id, asRadio)) radio.listen(id, true, true);
  else phone.setChannel(id);
}

function removePlayerFromRadio(channel: unknown): void {
  const id = toChannel(channel);
  if (id === null || id === 0) return;
  if (id === state.callChannel) phone.setChannel(0);
  else radio.listen(id, false);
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

/** TokoVoip's proximity mode: 1 normal, 2 whisper, 3 shout. */
function modeOf(serverId: number): number {
  const mode = proximityBag.get(serverId)?.mode.toLowerCase() ?? "";
  return mode.includes("whisper") ? 2 : mode.includes("shout") ? 3 : 1;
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
      const own = local.get(`${serverId}|${key}`);
      return own !== undefined ? own : Player(serverId).state[TOKO.bag + key];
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
  // the talked-on channel is the one built-in key scripts set
  if (own && key === "radio:channel") {
    const channel = toChannel(data);
    if (channel !== null && state.radios.has(channel)) radio.setActive(channel);
    return;
  }
  // the server's answer for data it keeps on this client only
  if (shared === true && own && fromServer()) shared = false;
  if (shared === true && own) {
    local.delete(`${serverId}|${key}`);
    emitNet(TOKO.setData, serverId, key, data, true);
    return;
  }
  if (data === undefined || data === null) local.delete(`${serverId}|${key}`);
  else local.set(`${serverId}|${key}`, data);
}

function setTokoProperty(key: unknown, value: unknown): void {
  if (key === "radioEnabled") state.radioEnabled = value === true;
  else if (key === "radioAnim") radioAnim.setDisabled(value !== true);
  else if (key === "radioClickMaxChannel" && typeof value === "number")
    radioMax = value;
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
