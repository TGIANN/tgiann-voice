import { onClientEvent, SharedRate } from "lib/server";
import { asArgs, createLogger } from "lib/shared";
import { ResourceName } from "common";
import { isChannel } from "common/channel";
import { RANGE_MAX, RANGE_MIN } from "common/proximity";
import { EVENTS, PMA, RADIO_CHANGES, RANGE_EVERY_MS } from "common/voice";
import { checks } from "./checks";
import { lacksRadio, noteRadioJoin } from "./radioItem";
import { router } from "./routing/backend";
import { groups, players, speakers } from "./state";

const log = createLogger(ResourceName);

const toIndex = ([v]: readonly unknown[]) =>
  asArgs(typeof v === "number" && Number.isInteger(v) && v >= 1 ? v : null);
const toRange = ([v]: readonly unknown[]): [number | null] | null =>
  v == null
    ? [null]
    : typeof v === "number" && v >= RANGE_MIN && v <= RANGE_MAX
      ? [v]
      : null;
const toChannelArg = ([v]: readonly unknown[]) =>
  asArgs(isChannel(v) ? v : null);
const toBool = ([v]: readonly unknown[]) =>
  asArgs(typeof v === "boolean" ? v : null);
const perSecond = (count: number) => ({ count, windowMs: 1000 });
/**
 * Every request that changes a player's frequencies or call shares this budget, charged per change: each change
 * reaches every member, a request that changes nothing costs nothing. Room for the client's paced batches
 * (`RADIO_CHANGES`) arriving bunched up.
 */
export const membership = new SharedRate(
  "frequency and call changes",
  3 * RADIO_CHANGES.max,
  2 * RADIO_CHANGES.everyMs,
);
const oneChange = { rate: membership };

/** Leaves, then joins (the radio item rule), then the frequency to talk on (0 keeps the current one). */
export function changeRadios(
  source: number,
  changes: readonly (readonly [number, boolean])[],
  active: number,
): void {
  for (const [channel, on] of changes)
    if (!on) groups.listen(source, channel, false);
  // the radio item is asked about only for a frequency not held yet
  const radios = players.get(source)?.radios;
  if (
    changes.some(([channel, on]) => on && !radios?.has(channel)) &&
    !lacksRadio(source)
  )
    for (const [channel, on] of changes)
      if (on && groups.listen(source, channel, true))
        noteRadioJoin(source, channel);
  if (active !== 0 && players.get(source)?.radio !== active)
    groups.setActive(source, active);
}

/** A call asked for by the client: joining needs a phone script's check (or the settings' switch), hanging up is always allowed. */
export function requestCall(source: number, channel: number): void {
  if (channel === 0 || checks.canClientJoinCall(source, channel))
    return groups.setCall(source, channel);
  log.warn(
    `player ${source} asked to join call ${channel}: refused (a phone script's addCallCheck or the clientCalls setting allows it)`,
  );
  groups.refuseCall(source);
}

const toChanges = ([list, active]: readonly unknown[]) => {
  if (!Array.isArray(list) || list.length > RADIO_CHANGES.max) return null;
  if (!isChannel(active)) return null;
  const changes: (readonly [number, boolean])[] = [];
  const seen = new Set<number>();
  for (const change of list as unknown[]) {
    if (!Array.isArray(change)) return null;
    const [channel, on] = change as unknown[];
    if (!isChannel(channel) || channel === 0 || typeof on !== "boolean")
      return null;
    // one change per frequency (the client sends its last ask only)
    if (seen.has(channel)) return null;
    seen.add(channel);
    changes.push([channel, on]);
  }
  return [changes, active] as const;
};

onClientEvent(
  EVENTS.setMode,
  { args: toIndex, rate: perSecond(2) },
  (source, index) => players.setMode(source, index),
);
// Clients pick the settings' ranges only; a script range from a client is taken on Mumble (its audio is client-routed
// anyway), never on Enhanced, where the server would carry the voice that far.
onClientEvent(
  EVENTS.setRange,
  // wider than the client's pace, so requests that arrive close together are not dropped
  {
    args: toRange,
    rate: { count: 3, windowMs: 2 * RANGE_EVERY_MS },
  },
  (source, range) =>
    router.backend === "mumble" || range === null
      ? players.setRange(source, range)
      : false,
);
onClientEvent(
  PMA.setPlayerRadio,
  {
    args: toChannelArg,
    rate: perSecond(2),
    share: {
      rate: membership,
      // the frequency talked on already, or leaving with none held, changes nothing
      cost: ([channel], source) => {
        const player = players.get(source);
        if (!player) return 0;
        if (channel === 0)
          return player.radios.size > 0 || player.radio !== 0 ? 1 : 0;
        return player.radio === channel && player.radios.has(channel) ? 0 : 1;
      },
    },
  },
  (source, channel) => {
    if (channel === 0) return groups.setRadio(source, 0);
    if (lacksRadio(source)) return groups.refuseRadio(source);
    groups.setRadio(source, channel);
    noteRadioJoin(source, channel);
  },
);
onClientEvent(
  EVENTS.radioChanges,
  {
    args: toChanges,
    // as wide as the shared budget, the real limit: a request asked at once sends the waiting batch out of pace first
    rate: { count: 3 * RADIO_CHANGES.max, windowMs: 2 * RADIO_CHANGES.everyMs },
    share: {
      rate: membership,
      // the frequencies that really change, and the talked-on one when it changes
      cost: ([changes, active], source) => {
        const player = players.get(source);
        if (!player) return 0;
        const changed = changes.filter(
          ([channel, on]) => on !== player.radios.has(channel),
        ).length;
        return changed + (active !== 0 && active !== player.radio ? 1 : 0);
      },
    },
  },
  changeRadios,
);
onClientEvent(
  EVENTS.radioActive,
  { args: toChannelArg, rate: perSecond(2) },
  (source, channel) => groups.setActive(source, channel),
);
onClientEvent(
  PMA.setTalkingOnRadio,
  { args: toBool, rate: perSecond(4) },
  (source, talking) => {
    // A radio taken away (robbed, stashed) ends the radio at the next press, whatever the client does.
    if (talking && lacksRadio(source)) return groups.setRadio(source, 0);
    groups.setRadioTalking(source, talking);
  },
);
onClientEvent(
  PMA.setPlayerCall,
  { args: toChannelArg, rate: perSecond(2), share: oneChange },
  (source, channel) => requestCall(source, channel),
);
onClientEvent(
  EVENTS.setSpeaker,
  { args: toBool, rate: perSecond(2) },
  (source, on) => speakers.set(source, on),
);
