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
import { JAMMER_PREFIX, parseJammer } from "common/signal";
import { state } from "./state";

/**
 * Jammers on the ground: every client draws the model locally from the server's GlobalState key of each jammer (a
 * networked object made by a client is refused under entity lockdown), only within `DRAW` metres, checked once a
 * second while any exists; an item jammer within `PICKUP` metres shows the pickup prompt. The server decides
 * everything else (`server/jammers.ts`).
 */
const jammers = new GlobalGroup(JAMMER_PREFIX, parseJammer);
const DRAW = 120;
const PICKUP = 1.8;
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
  const [px = 0, py = 0, pz = 0] = GetEntityCoords(cache.ped, false);
  let closest: string | null = null;
  let best = PICKUP;
  for (const id of jammers.ids()) {
    const j = jammers.get(id);
    if (!j) continue;
    const d = Math.hypot(px - j.x, py - j.y, pz - j.z);
    if (j.prop) {
      if (d <= DRAW && !props.has(id)) void spawn(id);
      else if (d > DRAW + 10 && props.has(id)) removeProp(id);
    }
    if (j.pickup && d <= best) {
      best = d;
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
    const [found, ground] = GetGroundZFor_3dCoord(x, y, z + 0.5, false);
    emitNet(
      EVENTS.jammerPlaced,
      x,
      y,
      found ? ground : z - 0.95,
      GetEntityHeading(ped),
    );
  })();
});

onStop(() => {
  for (const id of Array.from(props.keys())) removeProp(id);
});
