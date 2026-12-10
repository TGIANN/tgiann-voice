import {
  bridge,
  Cooldowns,
  every,
  onClientEvent,
  PlayerMap,
  PlayerState,
  stateBoolean,
} from "lib/server";
import { EVENTS, KEYS } from "common/voice";
import { content } from "./content";
import { players } from "./state";

/**
 * The megaphone (whip_voice server/megaphone.lua, LGPL-3.0): using the `megaphone` item raises it, and the server sets
 * the player's range to the config's `megaphoneRange` (both backends, through the same script range as
 * `setPlayerRange`); using it again, the client saying the hold ended, or the server's own check lowers it and gives
 * the range back. The item gone lowers it at once (a bridge's item count report). The
 * server check runs once a second only while someone holds one: a vehicle, cuffed or downed, the config switch off, and
 * the item only with an inventory that reports no counts. The `megaphone` player bag tells every client to draw the
 * prop locally.
 */
const up = new PlayerMap<true>({ onDrop: () => job.set(up.size > 0) });
const bag = new PlayerState(KEYS.megaphone, stateBoolean);
/** One raise or lower a second per player (item use allows far more). */
const uses = new Cooldowns();
const ITEM = "megaphone";

const inVehicle = (source: number) => {
  const ped = GetPlayerPed(String(source));
  return !ped || GetVehiclePedIsIn(ped, false) !== 0;
};

function lower(source: number): void {
  if (!up.has(source)) return;
  up.delete(source);
  job.set(up.size > 0);
  players.setRange(source, null);
  bag.set(source, undefined);
  emitNet(EVENTS.megaphone, source, false);
}

function raise(source: number): void {
  if (inVehicle(source) || !bridge.handsFree(source)) return;
  if (!players.setRange(source, content.settings.megaphoneRange)) return;
  up.set(source, true);
  job.set(true);
  bag.set(source, true);
  emitNet(EVENTS.megaphone, source, true);
}

const job = every(
  1000,
  () => {
    const off = !content.settings.megaphone;
    const counted = bridge.reportsCounts();
    for (const source of up.keys())
      if (
        off ||
        inVehicle(source) ||
        !bridge.handsFree(source) ||
        (!counted && !bridge.hasItem(source, ITEM))
      )
        lower(source);
  },
  { active: false, name: "megaphone check" },
);

bridge.registerUsableItem(ITEM, (source) => {
  if (!uses.take(source, 1000)) return;
  if (up.has(source)) lower(source);
  else if (content.settings.megaphone) raise(source);
});

onClientEvent(EVENTS.megaphoneDown, (source) => lower(source), {
  rate: { count: 2, windowMs: 1000 },
});

bridge.onUnload((source) => lower(source));

bridge.onCount((source, item, count) => {
  if (item === ITEM && count === 0) lower(source);
});

// Bags outlive a restart of tgiann-voice but `up` starts empty: nobody holds one now.
for (const id of getPlayers())
  if (bag.get(Number(id)) === true) bag.set(Number(id), undefined);
