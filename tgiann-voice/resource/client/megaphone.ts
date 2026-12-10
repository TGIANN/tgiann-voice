import {
  attachProp,
  cache,
  every,
  onServerEvent,
  onStop,
  PlayerState,
  requestAnimDict,
  stateBoolean,
} from "lib/client";
import { EVENTS, KEYS } from "common/voice";

/**
 * The megaphone (whip_voice / whip_core's `megaphone` emote, LGPL-3.0). The holder's client plays the hand-to-mouth
 * loop while the server keeps the range up; a vehicle, a weapon, going down, the anim ending or the last item gone
 * tells the server to lower it (the server checks the same on its own). The prop is local on every client, made from
 * the replicated `megaphone` player bag (a networked object made by a client is refused under entity lockdown), as
 * ai-police's handcuffs: a check once a second only while someone holds one, for players coming into view or respawned.
 */
const ANIM = {
  dict: "anim@heists@humane_labs@finale@keycards",
  clip: "ped_a_enter_loop",
};
const PROP = "prop_megaphone_01";
/** The hand bone whip_core attaches its megaphone to. */
const BONE = 4154;

// The local hold.
let held = false;
/** Bumped by every server up / down, so a raise that was still loading after a down gives up. */
let generation = 0;

function stopHold(): void {
  held = false;
  watch.set(false);
  StopAnimTask(cache.ped, ANIM.dict, ANIM.clip, 1);
}

function down(): void {
  if (!held) return;
  stopHold();
  emitNet(EVENTS.megaphoneDown);
}

const watch = every(
  250,
  () => {
    const ped = cache.ped;
    if (
      cache.vehicle !== false ||
      IsPedArmed(ped, 6) ||
      IsEntityDead(ped) ||
      !IsEntityPlayingAnim(ped, ANIM.dict, ANIM.clip, 3)
    )
      down();
  },
  { active: false, name: "megaphone hold" },
);

async function raise(mine: number): Promise<void> {
  try {
    await requestAnimDict(ANIM.dict);
  } catch {
    if (mine === generation) emitNet(EVENTS.megaphoneDown);
    return;
  }
  if (mine !== generation) return;
  TaskPlayAnim(
    cache.ped,
    ANIM.dict,
    ANIM.clip,
    3,
    3,
    -1,
    49,
    0,
    false,
    false,
    false,
  );
  held = true;
  // The anim needs a frame to start before the watch reads it.
  setTimeout(() => held && mine === generation && watch.set(true), 500);
}

onServerEvent(
  EVENTS.megaphone,
  { args: ([on]) => [on === true] as const },
  (on) => {
    generation++;
    if (on) void raise(generation);
    else stopHold();
  },
);

// Every holder's prop, drawn locally.
const holdingState = new PlayerState(KEYS.megaphone, stateBoolean);
const holding = new Set<number>();
const props = new Map<number, { prop: number; ped: number }>();
const pending = new Set<number>();
/** Holders out of scope since (game timer): one gone 30 s is forgotten (a disconnect sends this client no bag change). */
const missing = new Map<number, number>();
const FORGET_MS = 30_000;

function remove(serverId: number): void {
  const entry = props.get(serverId);
  if (!entry) return;
  props.delete(serverId);
  if (DoesEntityExist(entry.prop)) DeleteEntity(entry.prop);
}

async function attach(serverId: number, ped: number): Promise<void> {
  if (pending.has(serverId)) return;
  pending.add(serverId);
  const prop = await attachProp(PROP, {
    ped,
    bone: BONE,
    offset: { x: 0, y: -0.02, z: 0.11 },
    rotation: { x: 0, y: 0, z: 240 },
  });
  pending.delete(serverId);
  // Lowered, gone or respawned while the model loaded.
  if (!prop) return;
  if (!holding.has(serverId) || !DoesEntityExist(ped)) {
    DeleteEntity(prop);
    return;
  }
  remove(serverId);
  props.set(serverId, { prop, ped });
}

function check(): void {
  for (const serverId of holding) {
    const player = GetPlayerFromServerId(serverId);
    const ped = player === -1 ? 0 : GetPlayerPed(player);
    if (!ped || !DoesEntityExist(ped)) {
      remove(serverId);
      const since = missing.get(serverId) ?? GetGameTimer();
      missing.set(serverId, since);
      if (GetGameTimer() - since > FORGET_MS) {
        setHolding(serverId, false);
        // The mirror forgets too, so its next read is the bag as it is now; the holder is looked for every 5 s.
        holdingState.dropPlayer(serverId);
        dormant.set(serverId, GetGameTimer());
        dormantJob.set(true);
      }
      continue;
    }
    missing.delete(serverId);
    const entry = props.get(serverId);
    if (!entry || entry.ped !== ped || !DoesEntityExist(entry.prop))
      void attach(serverId, ped);
  }
}

const propJob = every(1000, check, { active: false, name: "megaphone props" });

/** Holders forgotten out of scope: back in scope and still holding, they get the prop again; dropped after 10 min. */
const dormant = new Map<number, number>();
const DORMANT_MS = 600_000;
const dormantJob = every(
  5000,
  () => {
    for (const [serverId, since] of dormant) {
      if (GetGameTimer() - since > DORMANT_MS) dormant.delete(serverId);
      else if (GetPlayerFromServerId(serverId) !== -1) {
        dormant.delete(serverId);
        if (holdingState.get(serverId) === true) setHolding(serverId, true);
      }
    }
    dormantJob.set(dormant.size > 0);
  },
  { active: false, name: "megaphone dormant holders" },
);

function setHolding(serverId: number, on: boolean): void {
  if (on) {
    holding.add(serverId);
    dormant.delete(serverId);
  } else {
    holding.delete(serverId);
    missing.delete(serverId);
    remove(serverId);
  }
  propJob.set(holding.size > 0);
  if (on) check();
}

holdingState.onChange((serverId, on) => setHolding(serverId, on === true));
// Holders already up when this resource starts.
for (const player of GetActivePlayers()) {
  const serverId = GetPlayerServerId(player);
  if (holdingState.get(serverId) === true) setHolding(serverId, true);
}

// attachProp removes its props on stop; the hold goes too.
onStop(() => {
  if (held) stopHold();
});
