import {
  bridge,
  ByResource,
  caller,
  Cooldowns,
  every,
  GlobalGroup,
  onClientEvent,
  PlayerMap,
  registerExport,
} from "lib/server";
import { bool, createLogger, isRecord, num } from "lib/shared";
import { Locale, ResourceName } from "common";
import { EVENTS } from "common/voice";
import {
  inJammerReach,
  JAMMER_PREFIX,
  parseJammer,
  type JammerView,
} from "common/signal";
import { content } from "./content";

const log = createLogger(ResourceName);

export interface Jammer extends JammerView {
  id: string;
  /** The player (license) who placed it from the item; null for scripts' jammers. */
  placedBy: string | null;
}

/**
 * Jammers: spheres that cut the radio and / or calls of everyone inside (their bars drop to 0, `signal.ts`). Placed
 * from the `jammer` item or added by scripts (`addJammer`); each belongs to the resource that made it and goes when
 * that resource stops. Every client sees the visible ones in GlobalState, one key per jammer
 * (`tgiann-voice:jammer:<id>`), to draw the prop and offer the pickup; item jammers outlive a tgiann-voice restart
 * in their key and are adopted again at start.
 */
const keys = new GlobalGroup(JAMMER_PREFIX, parseJammer);
const jammers = new ByResource<string, Jammer>({
  // tgiann-voice's own stop leaves its item jammers in their keys (and touches no routing that is shutting down)
  onDrop: (resource, id, jammer) => {
    if (resource !== ResourceName) gone(id, jammer);
  },
});
const listeners: Array<() => void> = [];
/** Item jammers each player (license) placed; relogging does not reset it. */
const placed = new Map<string, Set<string>>();
let counter = 0;
/** Server KVP of the placer per item jammer: the limit holds across a restart, the key clients see carries no id. */
const PLACER_KVP = "jammer:";

const viewOf = (j: Jammer): JammerView => ({
  x: j.x,
  y: j.y,
  z: j.z,
  heading: j.heading,
  radius: j.radius,
  radio: j.radio,
  phone: j.phone,
  prop: j.prop,
  pickup: j.pickup,
  ends: j.ends,
});

function changed(): void {
  expiry.set([...jammers.values()].some((j) => j.ends !== null));
  for (const listener of listeners) listener();
}

function gone(id: string, jammer: Jammer): void {
  keys.set(id, undefined);
  if (jammer.placedBy !== null) {
    placed.get(jammer.placedBy)?.delete(id);
    DeleteResourceKvpNoSync(PLACER_KVP + id);
  }
  changed();
}

export const jammerList = {
  /** Every jammer, while the `jammer` setting is on. */
  active(): Jammer[] {
    return content.settings.jammer ? [...jammers.values()] : [];
  },

  /** The kinds the jammers cut at a point. */
  cover(
    list: readonly Jammer[],
    x: number,
    y: number,
    z: number,
  ): { radio: boolean; phone: boolean } {
    let radio = false;
    let phone = false;
    for (const j of list) {
      if ((radio || !j.radio) && (phone || !j.phone)) continue;
      const dx = x - j.x;
      const dy = y - j.y;
      const dz = z - j.z;
      if (dx * dx + dy * dy + dz * dz > j.radius * j.radius) continue;
      radio ||= j.radio;
      phone ||= j.phone;
      if (radio && phone) break;
    }
    return { radio, phone };
  },

  onChange(listener: () => void): void {
    listeners.push(listener);
  },

  describe(): string[] {
    return [...jammers.entries()].map(
      ([id, j]) =>
        `jammer ${id} (${jammers.ownerOf(id)}): ${j.x.toFixed(1)},${j.y.toFixed(1)},${j.z.toFixed(1)} r ${j.radius}${j.radio ? " radio" : ""}${j.phone ? " phone" : ""}${j.pickup ? " item" : ""}`,
    );
  },
};

function add(
  view: JammerView,
  owner: string,
  placedBy: string | null,
  id = String(++counter),
): string {
  jammers.set(id, { ...view, id, placedBy }, owner);
  // a jammer nobody sees stays off the clients
  if (view.prop || view.pickup) keys.set(id, view);
  if (placedBy !== null) {
    let mine = placed.get(placedBy);
    if (!mine) placed.set(placedBy, (mine = new Set()));
    mine.add(id);
    SetResourceKvpNoSync(PLACER_KVP + id, placedBy);
  }
  changed();
  return id;
}

function remove(id: string): boolean {
  const jammer = jammers.get(id);
  if (!jammer) return false;
  jammers.delete(id);
  gone(id, jammer);
  return true;
}

const expiry = every(
  5_000,
  () => {
    const now = GetGameTimer();
    for (const [id, j] of Array.from(jammers.entries()))
      if (j.ends !== null && j.ends <= now) remove(id);
  },
  { active: false, name: "jammer battery" },
);

// The item jammers of the run before this one come back (the server game timer goes on across a restart); scripts
// add theirs again when tgiann-voice starts.
const placers = new Map<string, string>();
const find = StartFindKvp(PLACER_KVP);
for (let name = FindKvp(find); name; name = FindKvp(find))
  placers.set(name.slice(PLACER_KVP.length), GetResourceKvpString(name));
EndFindKvp(find);
for (const id of Array.from(keys.ids())) {
  const view = keys.get(id);
  counter = Math.max(counter, Number(id) || 0);
  if (view?.pickup) add(view, ResourceName, placers.get(id) || null, id);
  else keys.set(id, undefined);
  placers.delete(id);
}
// placers of jammers that did not come back (the server restarted)
for (const id of placers.keys()) DeleteResourceKvpNoSync(PLACER_KVP + id);

// The item.

const ITEM = "jammer";
/** Item uses waiting for the client's spot (game timer until it is accepted). */
const pending = new PlayerMap<number>();
const uses = new Cooldowns();
let warnedNoMover = false;

const pedAt = (source: number): [number, number, number] | null => {
  const ped = GetPlayerPed(String(source));
  if (!ped) return null;
  const [x = 0, y = 0, z = 0] = GetEntityCoords(ped);
  return [x, y, z];
};

/** On foot with free hands: placing and picking up need both. */
function canHandle(source: number): boolean {
  const ped = GetPlayerPed(String(source));
  return (
    !!ped && GetVehiclePedIsIn(ped, false) === 0 && bridge.handsFree(source)
  );
}

const license = (source: number): string =>
  GetPlayerIdentifierByType(String(source), "license") || `source:${source}`;

const placedCount = (source: number): number =>
  placed.get(license(source))?.size ?? 0;

const itemOn = () => content.settings.jammer && content.settings.jammerItem;

function use(source: number): void {
  if (!itemOn() || !uses.take(source, 1000)) return;
  if (!bridge.movesItems()) {
    if (!warnedNoMover) {
      warnedNoMover = true;
      log.warn(
        "the inventory bridge cannot take items (setItemMover): the jammer item cannot be placed",
      );
    }
    return;
  }
  if (!canHandle(source)) return;
  if (placedCount(source) >= content.settings.jammerPerPlayer)
    return bridge.notify(source, Locale("NOTIFY_JAMMER_LIMIT"), "error");
  pending.set(source, GetGameTimer() + 10_000);
  emitNet(EVENTS.jammerPlace, source);
}

const coord = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

onClientEvent(
  EVENTS.jammerPlaced,
  {
    args: ([x, y, z, heading]) => {
      const p = [coord(x), coord(y), coord(z), coord(heading)];
      return p.every((v) => v !== null)
        ? (p as [number, number, number, number])
        : null;
    },
    rate: { count: 2, windowMs: 1000 },
  },
  async (source, x, y, z, heading) => {
    const until = pending.get(source);
    pending.delete(source);
    if (until === undefined || until < GetGameTimer() || !itemOn()) return;
    const at = pedAt(source);
    if (!at || !inJammerReach(at, x, y, z) || !canHandle(source)) return;
    if (placedCount(source) >= content.settings.jammerPerPlayer) return;
    if (!(await bridge.moveItem(source, ITEM, -1))) return;
    const s = content.settings;
    add(
      {
        x,
        y,
        z,
        heading: ((heading % 360) + 360) % 360,
        radius: s.jammerRadius,
        radio: s.jammerRadio,
        phone: s.jammerPhone,
        prop: true,
        pickup: true,
        ends:
          s.jammerDuration > 0
            ? GetGameTimer() + s.jammerDuration * 60_000
            : null,
      },
      ResourceName,
      license(source),
    );
    bridge.notify(source, Locale("NOTIFY_JAMMER_PLACED"), "success");
  },
);

onClientEvent(
  EVENTS.jammerPickup,
  {
    args: ([id]) => (typeof id === "string" && id.length <= 16 ? [id] : null),
    rate: { count: 2, windowMs: 1000 },
  },
  async (source, id) => {
    const jammer = jammers.get(id);
    if (!jammer?.pickup) return;
    const at = pedAt(source);
    if (!at || !inJammerReach(at, jammer.x, jammer.y, jammer.z)) return;
    if (!canHandle(source)) return;
    const owner = jammers.ownerOf(id) ?? ResourceName;
    // Taken before the item is given: a second pickup meanwhile finds nothing, and a give that fails puts it back.
    remove(id);
    if (await bridge.moveItem(source, ITEM, 1)) return;
    add(viewOf(jammer), owner, jammer.placedBy, id);
    bridge.notify(source, Locale("NOTIFY_JAMMER_FULL"), "error");
  },
);

let registered = false;

/** Registered while the item is on; a framework keeps an old registration, so `use` checks again. */
function updateRegistration(): void {
  const on = itemOn();
  if (on === registered) return;
  registered = on;
  if (on) bridge.registerUsableItem(ITEM, use);
  else bridge.unregisterUsableItem(ITEM);
}

updateRegistration();
content.onSettings((next, old) => {
  updateRegistration();
  if (next.jammer !== old.jammer) changed();
});

// Scripts' jammers.

function readJammer(value: unknown): JammerView | null {
  if (!isRecord(value)) return null;
  const x = num(value.x, NaN, -20000, 20000);
  const y = num(value.y, NaN, -20000, 20000);
  const z = num(value.z, NaN, -1000, 3000);
  if ([x, y, z].some(Number.isNaN)) return null;
  const s = content.settings;
  const minutes = num(value.minutes, 0, 0, 1440);
  return {
    x,
    y,
    z,
    heading: num(value.heading, 0, 0, 360),
    radius: num(value.radius, s.jammerRadius, 1, 5000),
    radio: bool(value.radio, s.jammerRadio),
    phone: bool(value.phone, s.jammerPhone),
    prop: bool(value.prop, false),
    pickup: false,
    ends: minutes > 0 ? GetGameTimer() + minutes * 60_000 : null,
  };
}

registerExport("addJammer", (value: unknown) => {
  const view = readJammer(value);
  if (!view) return false;
  return add(view, caller(), null);
});
registerExport("removeJammer", (id: unknown) => {
  const key = String(id);
  const owner = jammers.ownerOf(key);
  return owner !== undefined && owner === caller() && remove(key);
});
registerExport("getJammers", () =>
  [...jammers.entries()].map(([id, j]) => ({
    id,
    owner: jammers.ownerOf(id),
    x: j.x,
    y: j.y,
    z: j.z,
    radius: j.radius,
    radio: j.radio,
    phone: j.phone,
  })),
);
