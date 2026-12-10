import { isRecord, num } from "lib/shared";

/** What a signal and a jammer act on: the radio, phone calls. */
export type SignalKind = "radio" | "phone";
export const SIGNAL_KINDS: readonly SignalKind[] = ["radio", "phone"];
export const isSignalKind = (v: unknown): v is SignalKind =>
  v === "radio" || v === "phone";

/** Full bars: no tower system, or inside a tower's full range. */
export const FULL_BARS = 4;

/** A tower: full bars within `fullRange` metres (2D), then 3 / 2 / 1 in equal steps up to `maxRange`, none past it. */
export interface Tower {
  x: number;
  y: number;
  z: number;
  fullRange: number;
  maxRange: number;
  /** The kinds it carries; both when a row does not say. */
  radio: boolean;
  phone: boolean;
}

/** A dead zone: takes `penalty` bars off inside a sphere, or inside the interior whose origin is at x / y (`mlo`). */
export interface Zone {
  type: "sphere" | "mlo";
  x: number;
  y: number;
  z: number;
  radius: number;
  penalty: number;
  /** The kinds it cuts; both when a row does not say. */
  radio: boolean;
  phone: boolean;
}

/** Towers and dead zones in one set: the data file's, or what scripts gave (`setSignalTowers`). */
export interface SignalSet {
  towers: Tower[];
  zones: Zone[];
}

const RANGE_GAP = 50;

function readKinds(row: Record<string, unknown>): {
  radio: boolean;
  phone: boolean;
} {
  if (!Array.isArray(row.kinds)) return { radio: true, phone: true };
  return {
    radio: row.kinds.includes("radio"),
    phone: row.kinds.includes("phone"),
  };
}

export function readTower(value: unknown): Tower | null {
  if (!isRecord(value)) return null;
  const x = num(value.x, NaN, -20000, 20000);
  const y = num(value.y, NaN, -20000, 20000);
  if (Number.isNaN(x) || Number.isNaN(y)) return null;
  const fullRange = num(value.fullRange, 500, 0, 19950);
  const maxRange = Math.max(
    fullRange + RANGE_GAP,
    num(value.maxRange, 1500, 50, 20000),
  );
  return {
    x,
    y,
    z: num(value.z, 0, -1000, 3000),
    fullRange,
    maxRange,
    ...readKinds(value),
  };
}

export function readZone(value: unknown): Zone | null {
  if (!isRecord(value)) return null;
  const x = num(value.x, NaN, -20000, 20000);
  const y = num(value.y, NaN, -20000, 20000);
  if (Number.isNaN(x) || Number.isNaN(y)) return null;
  return {
    type: value.type === "mlo" ? "mlo" : "sphere",
    x,
    y,
    z: num(value.z, 0, -1000, 3000),
    radius: num(value.radius, 100, 1, 5000),
    penalty: Math.round(num(value.penalty, 4, 1, 4)),
    ...readKinds(value),
  };
}

const rows = <T>(value: unknown, read: (row: unknown) => T | null): T[] => {
  const list = Array.isArray(value)
    ? value
    : isRecord(value)
      ? Object.values(value)
      : [];
  return list.map(read).filter((row): row is T => row !== null);
};

/** `{ towers, zones }` as lists or keyed tables; bad rows are left out. */
export function readSignalSet(value: unknown): SignalSet {
  if (!isRecord(value)) return { towers: [], zones: [] };
  return {
    towers: rows(value.towers, readTower),
    zones: rows(value.zones, readZone),
  };
}

/** The bars one tower gives at a 2D distance. */
export function towerBars(distance: number, tower: Tower): number {
  if (distance <= tower.fullRange) return FULL_BARS;
  if (distance >= tower.maxRange) return 0;
  return (
    3 -
    Math.floor(
      ((distance - tower.fullRange) / (tower.maxRange - tower.fullRange)) * 3,
    )
  );
}

/** A jammer as every client sees it (GlobalState `tgiann-voice:jammer:<id>`): where it is and what it blocks. */
export interface JammerView {
  x: number;
  y: number;
  z: number;
  heading: number;
  radius: number;
  radio: boolean;
  phone: boolean;
  /** Clients draw the jammer model on the ground. */
  prop: boolean;
  /** Placed from the jammer item: anyone can pick it up. */
  pickup: boolean;
  /** Server game timer when its battery runs out; null: until removed. */
  ends: number | null;
}

export const JAMMER_PREFIX = "tgiann-voice:jammer:";

export const parseJammer = (value: unknown): JammerView | undefined => {
  if (!isRecord(value)) return undefined;
  const x = num(value.x, NaN);
  const y = num(value.y, NaN);
  const z = num(value.z, NaN);
  if ([x, y, z].some(Number.isNaN)) return undefined;
  return {
    x,
    y,
    z,
    heading: num(value.heading, 0, 0, 360),
    radius: num(value.radius, 30, 1, 5000),
    radio: value.radio === true,
    phone: value.phone === true,
    prop: value.prop === true,
    pickup: value.pickup === true,
    ends: typeof value.ends === "number" ? value.ends : null,
  };
};

/** How far a jammer can be put down or picked up, from a player's position (about 1 m above the feet). */
const REACH = 2;
const FEET = 1;
const STEP = 1;

export function inJammerReach(
  ped: readonly [number, number, number],
  x: number,
  y: number,
  z: number,
): boolean {
  const dx = ped[0] - x;
  const dy = ped[1] - y;
  return (
    dx * dx + dy * dy <= REACH * REACH && Math.abs(ped[2] - FEET - z) <= STEP
  );
}
