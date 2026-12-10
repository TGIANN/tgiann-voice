import {
  ByResource,
  caller,
  every,
  onClientEvent,
  playerPositions,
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
  type Tower,
  type Zone,
} from "common/signal";
import { barsOf, playerBars } from "./bars";
import { content } from "./content";
import { jammerList, type Jammer } from "./jammers";
import { groups, players, speakers } from "./state";

const log = createLogger(ResourceName);

/**
 * Tower signal for the radio and calls, measured on the server from server positions: the best tower carrying the kind
 * gives 4 bars within its full range, then 3 / 2 / 1 in equal steps up to its max range; an interior takes the
 * settings' penalty off, a dead zone its own (the highest one counts); a jammer of the kind makes it 0. A kind whose
 * signal is off stays at 4 (jammers still cut it). Towers and zones come from `data/signal.json`, or from the scripts
 * that gave a set (`setSignalTowers`): a kind any script gives towers for takes the scripts' towers and zones for
 * it, the other kind keeps the file's. The client only says which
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

/** The scripts' towers and zones, and the file's for a kind no script gives towers for. */
function setChanged(): void {
  const sets = [...scriptSets.values()];
  const towers = sets.flatMap((s) => s.towers);
  const own = {
    radio: towers.some((t) => t.radio),
    phone: towers.some((t) => t.phone),
  };
  const fileRows = <T extends Tower | Zone>(rows: readonly T[]): T[] =>
    rows.flatMap((row) => {
      const radio = row.radio && !own.radio;
      const phone = row.phone && !own.phone;
      return radio || phone ? [{ ...row, radio, phone }] : [];
    });
  set = {
    towers: [...towers, ...fileRows(fileSet.towers)],
    zones: [...sets.flatMap((s) => s.zones), ...fileRows(fileSet.zones)],
  };
  schedule();
}

/** The interior origin each player is in (their client's report); none outside. */
const interiors = new PlayerMap<[number, number]>();
const MLO_MATCH = 1;
const NO_PENALTY: Record<SignalKind, number> = { radio: 0, phone: 0 };

/** The highest dead zone penalty of each kind at a point (at least the interior one inside an interior). */
function penaltyAt(
  x: number,
  y: number,
  z: number,
  interior: [number, number] | undefined,
): Record<SignalKind, number> {
  const base = interior ? content.settings.signalInteriorPenalty : 0;
  const penalty = { radio: base, phone: base };
  for (const zone of set.zones) {
    const radio = zone.radio && zone.penalty > penalty.radio;
    const phone = zone.phone && zone.penalty > penalty.phone;
    if (!radio && !phone) continue;
    let inside: boolean;
    if (zone.type === "mlo")
      inside =
        interior !== undefined &&
        Math.abs(interior[0] - zone.x) < MLO_MATCH &&
        Math.abs(interior[1] - zone.y) < MLO_MATCH;
    else {
      const dx = x - zone.x;
      const dy = y - zone.y;
      const dz = z - zone.z;
      inside = dx * dx + dy * dy + dz * dz <= zone.radius * zone.radius;
    }
    if (!inside) continue;
    if (radio) penalty.radio = zone.penalty;
    if (phone) penalty.phone = zone.penalty;
  }
  return penalty;
}

/** Both kinds' bars at a point, in one walk over the towers. */
function measure(
  x: number,
  y: number,
  z: number,
  interior: [number, number] | undefined,
  jammers: readonly Jammer[],
): Record<SignalKind, number> {
  const s = content.settings;
  const jam = jammerList.cover(jammers, x, y, z);
  const wantRadio = s.signalRadio && !jam.radio;
  const wantPhone = s.signalPhone && !jam.phone;
  let radio = 0;
  let phone = 0;
  if (wantRadio || wantPhone)
    for (const tower of set.towers) {
      const forRadio = wantRadio && tower.radio && radio < FULL_BARS;
      const forPhone = wantPhone && tower.phone && phone < FULL_BARS;
      if (!forRadio && !forPhone) continue;
      const dx = x - tower.x;
      const dy = y - tower.y;
      const d2 = dx * dx + dy * dy;
      if (d2 >= tower.maxRange * tower.maxRange) continue;
      const bars = towerBars(Math.sqrt(d2), tower);
      if (forRadio && bars > radio) radio = bars;
      if (forPhone && bars > phone) phone = bars;
      if (
        (!wantRadio || radio === FULL_BARS) &&
        (!wantPhone || phone === FULL_BARS)
      )
        break;
    }
  const penalty =
    (wantRadio && radio > 0) || (wantPhone && phone > 0)
      ? penaltyAt(x, y, z, interior)
      : NO_PENALTY;
  const bars = (
    kind: SignalKind,
    jammed: boolean,
    wanted: boolean,
    best: number,
  ) => (jammed ? 0 : wanted ? Math.max(0, best - penalty[kind]) : FULL_BARS);
  return {
    radio: bars("radio", jam.radio, wantRadio, radio),
    phone: bars("phone", jam.phone, wantPhone, phone),
  };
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
    if (kind === "phone") speakers.signalChanged(source);
    emit(SIGNAL_CHANGED, source, kind, next[kind]);
  }
}

function pass(): void {
  const jammers = jammerList.active();
  const positions = playerPositions();
  for (const player of players.all()) {
    const at = positions.get(player.source);
    if (!at) continue;
    apply(
      player.source,
      measure(at[0], at[1], at[2], interiors.get(player.source), jammers),
    );
  }
  speakers.flush();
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
    speakers.flush();
    return;
  }
  if (!job) {
    interval = content.settings.signalInterval;
    job = every(interval, pass, { name: "signal" });
  }
  pass();
}

let queued = false;

/** Changes in one tick (an owner's jammers going together, a settings write) measure once, on the next tick. */
function schedule(): void {
  if (queued) return;
  queued = true;
  setTimeout(() => {
    queued = false;
    refresh();
  }, 0);
}

content.onSettings(schedule);
jammerList.onChange(schedule);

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
  (source) => {
    emitNet(
      EVENTS.signal,
      source,
      barsOf(source, "radio"),
      barsOf(source, "phone"),
    );
    // the bars of the players it hears, lost too if they were sent before this client's handlers existed
    groups.sendPeerBars(source);
  },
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
