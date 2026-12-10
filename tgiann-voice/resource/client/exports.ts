import { provideExport, registerExport } from "lib/client";
import { isRecord } from "lib/shared";
import { toChannel } from "common/channel";
import { radioAnim } from "./anim";
import { effects } from "./effects";
import { isServerId } from "./members";
import { mumble } from "./mumble";
import { phone } from "./phone";
import { proximity } from "./proximity";
import { radio } from "./radio";
import { signal } from "./signal";
import { isSignalKind } from "common/signal";
import { backendKey, log, state } from "./state";
import { registerSubmixExports } from "./submixExports";

// oxlint-disable-next-line typescript/no-explicit-any -- export arguments come from any resource; each is parsed below
type Handler = (...args: any[]) => unknown;

/** An export under tgiann-voice's name and pma-voice's (provide does not alias exports). */
function both(name: string, fn: Handler): void {
  registerExport(name, fn);
  provideExport("pma-voice", name, fn);
}

/** More than any server has players: a bigger set is a script's mistake. */
const MAX_TARGETS = 2048;
const MAX_SERVER_ID = 65535;

/**
 * Server ids as a list or as the keys of a `{ [serverId] = true }` table; nil is none. A Lua table whose keys are
 * exactly 1..n arrives as an array of its values, so `true` at index i is server id i + 1.
 */
function serverIds(value: unknown): Set<number> {
  const ids = new Set<number>();
  const add = (v: unknown) => {
    if (ids.size >= MAX_TARGETS) return;
    const id = typeof v === "string" && /^\d+$/.test(v) ? Number(v) : v;
    if (isServerId(id) && id <= MAX_SERVER_ID) ids.add(id);
  };
  if (Array.isArray(value))
    value.forEach((v, index) => add(v === true ? index + 1 : v));
  else if (isRecord(value)) Object.keys(value).forEach(add);
  return ids;
}

const channelArg = (value: unknown): number => {
  const channel = toChannel(value);
  if (channel === null) throw new Error("'channel' expected a number");
  return channel;
};

/** Volume 0-100, one kind or both. */
function setVolume(volume: unknown, kind?: "radio" | "phone"): void {
  if (typeof volume !== "number" || volume < 0 || volume > 100)
    throw new Error("'volume' expected a number from 0 to 100");
  if (kind) state.prefs[kind] = volume;
  else state.prefs.radio = state.prefs.phone = volume;
  state.savePrefs();
}

/** The client exports: pma-voice's contract (and its mumble-voip / tokovoip aliases) plus tgiann-voice's own. */
export function registerClientExports(): void {
  const setRadio = (channel: unknown) => radio.setChannel(channelArg(channel));
  both("setRadioChannel", setRadio);
  both("SetRadioChannel", setRadio);
  both("addPlayerToRadio", setRadio);
  both("removePlayerFromRadio", () => radio.setChannel(0));

  const setCall = (channel: unknown) => phone.setChannel(channelArg(channel));
  both("setCallChannel", setCall);
  both("SetCallChannel", setCall);
  both("addPlayerToCall", setCall);
  both("removePlayerFromCall", () => phone.setChannel(0));

  both("setRadioVolume", (v: unknown) => setVolume(v, "radio"));
  both("getRadioVolume", () => state.volume("radio"));
  both("setCallVolume", (v: unknown) => setVolume(v, "phone"));
  both("getCallVolume", () => state.volume("phone"));

  const setProperty = (kind: unknown, value: unknown) => {
    if (kind === "radioEnabled") state.radioEnabled = value === true;
    else if (kind === "micClicks") {
      state.prefs.micClicks = value === true || value === "true";
      state.savePrefs();
    }
  };
  both("setVoiceProperty", setProperty);
  both("SetMumbleProperty", setProperty);
  both("SetTokoProperty", setProperty);

  both("overrideProximityRange", (range: unknown, disableCycle: unknown) =>
    proximity.override(range, disableCycle),
  );
  both("clearProximityOverride", () => proximity.clear());
  both("setAllowProximityCycleState", (blocked: unknown) => {
    if (typeof blocked !== "boolean")
      throw new Error("'state' expected a boolean");
    state.cycleBlocked = blocked;
  });
  both("overrideProximityCheck", (fn: unknown) => mumble.setCheck(fn));
  both("resetProximityCheck", () => mumble.resetCheck());
  both("setVoiceState", (mode: unknown, channel: unknown) => {
    if (backendKey.get() !== "mumble")
      return log.warn("setVoiceState works only on the Mumble backend");
    void mumble.setVoiceState(mode, channel);
  });
  both("toggleMutePlayer", (serverId: unknown) => {
    if (typeof serverId === "number") effects.toggleMute(serverId);
  });
  both("toggleRadioAnim", () => radioAnim.setDisabled(!radioAnim.disabled));
  both("getRadioAnimState", () => radioAnim.disabled);
  registerExport("setRadioAnimDisabled", (disabled: unknown) =>
    radioAnim.setDisabled(disabled === true),
  );

  // Several resources can turn the radio off without undoing each other.
  both("addRadioDisableBit", (bit: unknown) => {
    if (typeof bit === "number") state.radioDisableBits |= bit;
  });
  both("removeRadioDisableBit", (bit: unknown) => {
    if (typeof bit === "number") state.radioDisableBits &= ~bit;
  });

  // Several frequencies at once: hear every joined one, talk on the active one.
  registerExport("addRadioChannel", (channel: unknown) =>
    radio.listen(channelArg(channel), true),
  );
  registerExport("removeRadioChannel", (channel: unknown) =>
    radio.listen(channelArg(channel), false),
  );
  registerExport("setActiveRadioChannel", (channel: unknown) =>
    radio.setActive(channelArg(channel)),
  );
  registerExport("getRadioChannels", () => ({
    active: state.radioChannel,
    channels: [...state.radios.keys()],
  }));

  // Phone loudspeaker: players next to the phone hear the call.
  registerExport("setCallSpeaker", (on: unknown) =>
    phone.setSpeaker(on === true),
  );
  registerExport("getCallSpeaker", () => phone.speaker());

  registerExport("cycleProximity", () => proximity.cycle());
  // A script that routes its own audio on Mumble (a radio, a phone) names who must hear this player.
  registerExport("setVoiceTargets", (players: unknown) =>
    mumble.setScriptTargets(serverIds(players)),
  );
  registerExport("getBackend", () => backendKey.get() ?? null);
  registerExport("isRadioTalking", () => state.radioPressed);
  // Signal bars (0-4) of the radio or the phone; both when no kind is given.
  registerExport("getSignal", (kind: unknown) =>
    isSignalKind(kind) ? signal.own[kind] : { ...signal.own },
  );
  registerSubmixExports(both);
}

registerClientExports();
