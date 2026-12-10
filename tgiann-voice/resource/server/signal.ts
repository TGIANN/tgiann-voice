import {
  ByResource,
  caller,
  every,
  onClientEvent,
  PlayerMap,
  registerExport,
  type Job,
} from "lib/server";
import { createLogger, isRecord } from "lib/shared";
import { ResourceName } from "common";
import { EVENTS, SIGNAL_CHANGED } from "common/voice";
import {
  FULL_BARS,
  isSignalKind,
  readSignalSet,
  SIGNAL_KINDS,
  towerBars,
  type SignalKind,
  type SignalSet,
} from "common/signal";
import { barsOf, playerBars } from "./bars";
import { content } from "./content";
import { jammerList, type Jammer } from "./jammers";
import { groups, players } from "./state";

const log = createLogger(ResourceName);

/**
 * Tower signal for the radio and calls, measured on the server from server positions: the best tower carrying the kind
 * gives 4 bars within its full range, then 3 / 2 / 1 in equal steps up to its max range; an interior takes the
 * settings' penalty off, a dead zone its own (the highest one counts); a jammer of the kind makes it 0. A kind whose
 * signal is off stays at 4 (jammers still cut it). Towers and zones come from `data/signal.json`, or from the scripts
 * that gave a set (`setSignalTowers`): while any does, theirs replace the file's. The client only says which
 * interior it is in. A change goes to that player (`signal`), to the members who hear them (`groups`) and to other
 * resources (`tgiann-voice:signalChanged`).
 */

function readFile(): SignalSet {
  const raw = LoadResourceFile(ResourceName, "data/signal.json");
  if (!raw) return { towers: [], zones: [] };
  try {
    return readSignalSet(JSON.parse(raw));
  } catch (error) {
    log.error("data/signal.json is not valid JSON", error);
    return { towers: [], zones: [] };
  }
}

const fileSet = readFile();
const scriptSets = new ByResource<string, SignalSet>({
  onDrop: () => setChanged(),
});
let set: SignalSet = fileSet;

function setChanged(): void {
  if (scriptSets.size === 0) set = fileSet;
  else {
    const all = [...scriptSets.values()];
    set = {
      towers: all.flatMap((s) => s.towers),
      zones: all.flatMap((s) => s.zones),
    };
  }
  refresh();
}

/** The interior origin each player is in (their client's report); none outside. */
const interiors = new PlayerMap<[number, number]>();
const MLO_MATCH = 1;

function measure(
  kind: SignalKind,
  x: number,
  y: number,
  z: number,
  interior: [number, number] | undefined,
  jammers: readonly Jammer[],
): number {
  if (jammerList.covers(jammers, kind, x, y, z)) return 0;
  const s = content.settings;
  if (!(kind === "radio" ? s.signalRadio : s.signalPhone)) return FULL_BARS;
  let best = 0;
  for (const tower of set.towers) {
    if (!tower[kind]) continue;
    const bars = towerBars(Math.hypot(x - tower.x, y - tower.y), tower);
    if (bars > best && (best = bars) === FULL_BARS) break;
  }
  if (best === 0) return 0;
  let penalty = interior ? s.signalInteriorPenalty : 0;
  for (const zone of set.zones) {
    if (zone.penalty <= penalty) continue;
    const inside =
      zone.type === "mlo"
        ? interior !== undefined &&
          Math.abs(interior[0] - zone.x) < MLO_MATCH &&
          Math.abs(interior[1] - zone.y) < MLO_MATCH
        : Math.hypot(x - zone.x, y - zone.y, z - zone.z) <= zone.radius;
    if (inside) penalty = zone.penalty;
  }
  return Math.max(0, best - penalty);
}

function apply(source: number, next: Record<SignalKind, number>): void {
  const old = playerBars.get(source);
  if (old && old.radio === next.radio && old.phone === next.phone) return;
  if (!old && next.radio === FULL_BARS && next.phone === FULL_BARS) return;
  if (next.radio === FULL_BARS && next.phone === FULL_BARS)
    playerBars.delete(source);
  else playerBars.set(source, next);
  emitNet(EVENTS.signal, source, next.radio, next.phone);
  for (const kind of SIGNAL_KINDS) {
    const was = old?.[kind] ?? FULL_BARS;
    if (was === next[kind]) continue;
    groups.signalChanged(source, kind, next[kind], was);
    emit(SIGNAL_CHANGED, source, kind, next[kind]);
  }
}

function pass(): void {
  const jammers = jammerList.active();
  for (const player of players.all()) {
    const ped = GetPlayerPed(String(player.source));
    if (!ped) continue;
    const [x = 0, y = 0, z = 0] = GetEntityCoords(ped);
    const interior = interiors.get(player.source);
    apply(player.source, {
      radio: measure("radio", x, y, z, interior, jammers),
      phone: measure("phone", x, y, z, interior, jammers),
    });
  }
}

const needed = (): boolean => {
  const s = content.settings;
  return s.signalRadio || s.signalPhone || jammerList.active().length > 0;
};

let job: Job | null = null;
let interval = 0;

/** Runs the pass only while a signal or a jammer exists; otherwise everyone is back to full bars at once. */
function refresh(): void {
  const on = needed();
  if (job && (!on || interval !== content.settings.signalInterval)) {
    job.stop();
    job = null;
  }
  if (!on) {
    for (const source of Array.from(playerBars.keys()))
      apply(source, { radio: FULL_BARS, phone: FULL_BARS });
    return;
  }
  if (!job) {
    interval = content.settings.signalInterval;
    job = every(interval, pass, { name: "signal" });
  }
  pass();
}

content.onSettings(refresh);
jammerList.onChange(refresh);

onClientEvent(
  EVENTS.interior,
  {
    args: ([x, y]): [[number, number] | null] | null =>
      x == null
        ? [null]
        : typeof x === "number" &&
            typeof y === "number" &&
            Number.isFinite(x) &&
            Number.isFinite(y)
          ? [[x, y]]
          : null,
    rate: { count: 4, windowMs: 1000 },
  },
  (source, origin) => {
    if (origin === null) interiors.delete(source);
    else interiors.set(source, origin);
  },
);

onClientEvent(
  EVENTS.signalSync,
  (source) =>
    emitNet(
      EVENTS.signal,
      source,
      barsOf(source, "radio"),
      barsOf(source, "phone"),
    ),
  { rate: { count: 1, windowMs: 1000 } },
);

refresh();

/** For `voicedebug`. */
export function describeSignal(): string[] {
  const s = content.settings;
  const lines = [
    `signal: radio ${s.signalRadio ? "on" : "off"}, phone ${s.signalPhone ? "on" : "off"}, ${set.towers.length} towers, ${set.zones.length} zones${scriptSets.size > 0 ? ` (from ${[...new Set([...scriptSets.entries()].map(([owner]) => owner))].join(", ")})` : " (data/signal.json)"}`,
  ];
  for (const [source, bars] of playerBars)
    lines.push(
      `signal ${source}: radio ${bars.radio}, phone ${bars.phone}${interiors.has(source) ? " (interior)" : ""}`,
    );
  return [...lines, ...jammerList.describe()];
}

registerExport("getPlayerSignal", (source: unknown, kind: unknown) => {
  const id = Number(source);
  if (isSignalKind(kind)) return barsOf(id, kind);
  return { radio: barsOf(id, "radio"), phone: barsOf(id, "phone") };
});
registerExport("setSignalTowers", (value: unknown) => {
  const owner = caller();
  if (value === null || value === undefined || value === false) {
    if (scriptSets.delete(owner)) setChanged();
    return true;
  }
  if (!isRecord(value)) return false;
  scriptSets.set(owner, readSignalSet(value), owner);
  setChanged();
  return true;
});
