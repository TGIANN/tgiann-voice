import {
  cache,
  every,
  GlobalGroup,
  onServerEvent,
  onStop,
  playAnim,
  requestModel,
  TickLoop,
} from "lib/client";
import { sleep } from "lib/shared";
import { Locale } from "common";
import { EVENTS } from "common/voice";
import { inJammerReach, JAMMER_PREFIX, parseJammer } from "common/signal";
import { state } from "./state";

/**
 * Jammers on the ground: every client draws the model locally from the server's GlobalState key of each jammer (a
 * networked object made by a client is refused under entity lockdown), only within `DRAW` metres, checked once a
 * second while any exists; the closest item jammer within reach (the server's own rule) shows the pickup prompt.
 * Nothing shows while the `jammer` setting is off. The server decides everything else (`server/jammers.ts`).
 */
const jammers = new GlobalGroup(JAMMER_PREFIX, parseJammer);
const DRAW = 120;
const props = new Map<string, number>();
const loading = new Set<string>();
let nearest: string | null = null;

function removeProp(id: string): void {
  const prop = props.get(id);
  props.delete(id);
  if (prop !== undefined && DoesEntityExist(prop)) DeleteEntity(prop);
}

async function spawn(id: string): Promise<void> {
  const jammer = jammers.get(id);
  if (!jammer || loading.has(id)) return;
  loading.add(id);
  const hash = await requestModel(state.settings.jammerModel).catch(() => 0);
  loading.delete(id);
  // Picked up or gone while the model loaded.
  if (!hash || jammers.get(id) !== jammer || props.has(id)) {
    if (hash) SetModelAsNoLongerNeeded(hash);
    return;
  }
  const prop = CreateObject(
    hash,
    jammer.x,
    jammer.y,
    jammer.z,
    false,
    false,
    false,
  );
  SetModelAsNoLongerNeeded(hash);
  SetEntityHeading(prop, jammer.heading);
  PlaceObjectOnGroundProperly(prop);
  FreezeEntityPosition(prop, true);
  props.set(id, prop);
}

function check(): void {
  if (!state.settings.jammer) {
    for (const id of Array.from(props.keys())) removeProp(id);
    nearest = null;
    prompt.set(false);
    return;
  }
  const [px = 0, py = 0, pz = 0] = GetEntityCoords(cache.ped, false);
  let closest: string | null = null;
  let best = Infinity;
  for (const id of jammers.ids()) {
    const j = jammers.get(id);
    if (!j) continue;
    const dx = px - j.x;
    const dy = py - j.y;
    const dz = pz - j.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (j.prop) {
      if (d2 <= DRAW * DRAW && !props.has(id)) void spawn(id);
      else if (d2 > (DRAW + 10) ** 2 && props.has(id)) removeProp(id);
    }
    if (j.pickup && d2 < best && inJammerReach([px, py, pz], j.x, j.y, j.z)) {
      best = d2;
      closest = id;
    }
  }
  nearest = closest;
  prompt.set(nearest !== null);
}

const job = every(1000, check, { active: false, name: "jammer props" });

const prompt = new TickLoop(() => {
  if (nearest === null) return;
  BeginTextCommandDisplayHelp("STRING");
  AddTextComponentSubstringPlayerName(Locale("HELP_JAMMER_PICKUP"));
  EndTextCommandDisplayHelp(0, false, false, -1);
  if (IsControlJustReleased(0, 38) && cache.vehicle === false) {
    emitNet(EVENTS.jammerPickup, nearest);
    nearest = null;
    prompt.set(false);
  }
}, "jammer pickup");

function updateJob(): void {
  let any = false;
  for (const id of jammers.ids()) if (jammers.get(id)) any = true;
  job.set(any);
  if (any) return;
  prompt.set(false);
  nearest = null;
}

jammers.onChange((id, value) => {
  if (!value) removeProp(id);
  updateJob();
});
updateJob();

/** The item was used: crouch, put it down in front, tell the server where. */
onServerEvent(EVENTS.jammerPlace, () => {
  void (async () => {
    const ped = cache.ped;
    if (cache.vehicle !== false || IsEntityDead(ped)) return;
    await playAnim("pickup_object", "pickup_low", {
      flag: 0,
      duration: 1000,
    }).catch(() => undefined);
    await sleep(600);
    const [x = 0, y = 0, z = 0] = GetOffsetFromEntityInWorldCoords(
      ped,
      0,
      0.6,
      0,
    );
    // the floor below the ped's own height, not a counter or shelf it faces
    const [found, ground] = GetGroundZFor_3dCoord(x, y, z, false);
    const [px = 0, py = 0, pz = 0] = GetEntityCoords(ped, false);
    const spot =
      found && inJammerReach([px, py, pz], x, y, ground) ? ground : pz - 0.95;
    emitNet(EVENTS.jammerPlaced, x, y, spot, GetEntityHeading(ped));
  })();
});

onStop(() => {
  for (const id of Array.from(props.keys())) removeProp(id);
});
