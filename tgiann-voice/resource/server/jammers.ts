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
  JAMMER_PREFIX,
  parseJammer,
  type JammerView,
  type SignalKind,
} from "common/signal";
import { content } from "./content";

const log = createLogger(ResourceName);

export interface Jammer extends JammerView {
  id: string;
  /** The player who placed it from the item, while they are connected. */
  placedBy: number | null;
  /** Game timer when it is gone by itself; null: until removed. */
  expires: number | null;
}

/**
 * Jammers: spheres that cut the radio and / or calls of everyone inside (their bars drop to 0, `signal.ts`). Placed
 * from the `jammer` item or added by scripts (`addJammer`); each belongs to the resource that made it and goes when
 * that resource stops. Every client sees them in GlobalState, one key per jammer (`tgiann-voice:jammer:<id>`), to draw
 * the prop and offer the pickup.
 */
const keys = new GlobalGroup(JAMMER_PREFIX, parseJammer);
const jammers = new ByResource<string, Jammer>({
  onDrop: (_resource, id, jammer) => gone(id, jammer),
});
const listeners: Array<() => void> = [];
let counter = 0;

// A restart starts with no jammers (the item ones placed before it are lost with the run that held them).
for (const id of Array.from(keys.ids())) keys.set(id, undefined);

function changed(): void {
  expiry.set([...jammers.values()].some((j) => j.expires !== null));
  for (const listener of listeners) listener();
}

function gone(id: string, jammer: Jammer): void {
  keys.set(id, undefined);
  if (jammer.placedBy !== null) placed.get(jammer.placedBy)?.delete(id);
  changed();
}

export const jammerList = {
  /** Every jammer, while the `jammer` setting is on. */
  active(): Jammer[] {
    return content.settings.jammer ? [...jammers.values()] : [];
  },

  /** Whether a point is inside a jammer of this kind. */
  covers(
    list: readonly Jammer[],
    kind: SignalKind,
    x: number,
    y: number,
    z: number,
  ): boolean {
    for (const j of list) {
      if (!j[kind]) continue;
      const dx = x - j.x;
      const dy = y - j.y;
      const dz = z - j.z;
      if (dx * dx + dy * dy + dz * dz <= j.radius * j.radius) return true;
    }
    return false;
  },

  onChange(listener: () => void): void {
    listeners.push(listener);
  },

  describe(): string[] {
    return [...jammers.entries()].map(
      ([id, j]) =>
        `jammer ${id} (${jammers.ownerOf(id)}): ${j.x.toFixed(1)},${j.y.toFixed(1)},${j.z.toFixed(1)} r ${j.radius}${j.radio ? " radio" : ""}${j.phone ? " phone" : ""}${j.placedBy !== null ? ` by ${j.placedBy}` : ""}`,
    );
  },
};

function add(
  view: JammerView,
  owner: string,
  placedBy: number | null,
  minutes: number,
): string {
  const id = String(++counter);
  const jammer: Jammer = {
    ...view,
    id,
    placedBy,
    expires: minutes > 0 ? GetGameTimer() + minutes * 60_000 : null,
  };
  jammers.set(id, jammer, owner);
  keys.set(id, view);
  if (placedBy !== null) {
    let mine = placed.get(placedBy);
    if (!mine) placed.set(placedBy, (mine = new Set()));
    mine.add(id);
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
      if (j.expires !== null && j.expires <= now) remove(id);
  },
  { active: false, name: "jammer battery" },
);

// The item.

const ITEM = "jammer";
/** Jammers each player placed (a dropped player's stay in the world, no longer counted for anyone). */
const placed = new PlayerMap<Set<string>>({
  onDrop: (_source, ids) => {
    for (const id of ids) {
      const jammer = jammers.get(id);
      if (jammer) jammer.placedBy = null;
    }
  },
});
/** Item uses waiting for the client's spot (game timer until it is accepted). */
const pending = new PlayerMap<number>();
const uses = new Cooldowns();
/** Item jammers whose pickup is giving the item right now. */
const picking = new Set<string>();
const REACH = 3;
let warnedNoMover = false;

const pedAt = (source: number): [number, number, number] | null => {
  const ped = GetPlayerPed(String(source));
  if (!ped) return null;
  const [x = 0, y = 0, z = 0] = GetEntityCoords(ped);
  return [x, y, z];
};

const near = (source: number, x: number, y: number, z: number): boolean => {
  const at = pedAt(source);
  if (!at) return false;
  return (
    Math.hypot(at[0] - x, at[1] - y) <= REACH && Math.abs(at[2] - z) <= REACH
  );
};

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
  const ped = GetPlayerPed(String(source));
  if (!ped || GetVehiclePedIsIn(ped, false) !== 0 || !bridge.handsFree(source))
    return;
  if ((placed.get(source)?.size ?? 0) >= content.settings.jammerPerPlayer)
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
    if (!near(source, x, y, z)) return;
    if ((placed.get(source)?.size ?? 0) >= content.settings.jammerPerPlayer)
      return;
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
      },
      ResourceName,
      source,
      s.jammerDuration,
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
    if (!jammer?.pickup || picking.has(id)) return;
    if (!near(source, jammer.x, jammer.y, jammer.z)) return;
    if (!bridge.handsFree(source)) return;
    // One pickup at a time per jammer: two players taking it during the give would get two items.
    picking.add(id);
    try {
      if (!(await bridge.moveItem(source, ITEM, 1)))
        return bridge.notify(source, Locale("NOTIFY_JAMMER_FULL"), "error");
      remove(id);
    } finally {
      picking.delete(id);
    }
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

function readJammer(
  value: unknown,
): { view: JammerView; minutes: number } | null {
  if (!isRecord(value)) return null;
  const x = num(value.x, NaN, -20000, 20000);
  const y = num(value.y, NaN, -20000, 20000);
  const z = num(value.z, NaN, -1000, 3000);
  if ([x, y, z].some(Number.isNaN)) return null;
  const s = content.settings;
  return {
    view: {
      x,
      y,
      z,
      heading: num(value.heading, 0, 0, 360),
      radius: num(value.radius, s.jammerRadius, 1, 5000),
      radio: bool(value.radio, s.jammerRadio),
      phone: bool(value.phone, s.jammerPhone),
      prop: bool(value.prop, false),
      pickup: false,
    },
    minutes: num(value.minutes, 0, 0, 1440),
  };
}

registerExport("addJammer", (value: unknown) => {
  const read = readJammer(value);
  if (!read) return false;
  return add(read.view, caller(), null, read.minutes);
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
