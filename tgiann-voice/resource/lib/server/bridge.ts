import {
  createLogger,
  decideAccess,
  isPublic,
  isRecord,
  type AccessRule,
} from "../shared";
import { registerExport } from "../fivem/exports";
import { onDropped } from "./players";

/**
 * The framework side of tgiann-voice, fed from outside through server exports: a bridge (`bridge/*.lua` for ESX, QB,
 * Qbox, or ai-core's adapter, or a server's own file) tells who a player is, counts items and answers whether their
 * hands are free. The voice code reads only this module, so every framework goes through the same contract.
 */
const log = createLogger(GetCurrentResourceName());

/** What a bridge reports about a player with a character in the world. */
export interface PlayerInfo {
  /** The character's name (radio member names). */
  name: string;
  jobs: Array<{ job: string; grade: number }>;
  gangs: Array<{ gang: string; grade: number }>;
  /** The job the player is on duty in; null when off duty. A framework without duty reports the job itself. */
  dutyJob: string | null;
}

type Callback = (...args: unknown[]) => unknown;

const infos = new Map<number, PlayerInfo>();
const changeListeners: Array<(source: number) => void> = [];
const unloadListeners: Array<(source: number) => void> = [];
const countListeners: Array<
  (source: number, item: string, count: number) => void
> = [];
const countingListeners: Array<() => void> = [];
let itemCounter: Callback | null = null;
let handsCheck: Callback | null = null;
let usableRegistrar: Callback | null = null;
let countsReported = false;
const usable = new Map<string, (source: number) => void>();

const list = <T>(value: unknown, read: (row: unknown) => T | null): T[] =>
  Array.isArray(value)
    ? value.map(read).filter((row): row is T => row !== null)
    : [];

const membership =
  <K extends "job" | "gang">(key: K) =>
  (row: unknown): ({ [P in K]: string } & { grade: number }) | null => {
    if (!isRecord(row) || typeof row.name !== "string" || !row.name)
      return null;
    const grade = Number(row.grade);
    return {
      [key]: row.name,
      grade: Number.isFinite(grade) ? grade : 0,
    } as { [P in K]: string } & { grade: number };
  };

/** A bridge's player table (`{ name, jobs = {{ name, grade }}, gangs = {...}, dutyJob }`), checked field by field. */
function readInfo(value: unknown): PlayerInfo | null {
  if (!isRecord(value)) return null;
  return {
    name: typeof value.name === "string" ? value.name.slice(0, 64) : "",
    jobs: list(value.jobs, membership("job")),
    gangs: list(value.gangs, membership("gang")),
    dutyJob:
      typeof value.dutyJob === "string" && value.dutyJob
        ? value.dutyJob
        : null,
  };
}

function tell(listeners: Array<(source: number) => void>, source: number) {
  for (const listener of listeners) {
    try {
      listener(source);
    } catch (error) {
      log.error(`player change handler failed for ${source}`, error);
    }
  }
}

/** Every player's info goes with them. */
onDropped((source) => {
  if (infos.delete(source)) tell(unloadListeners, source);
});

export const bridge = {
  /** Whether a player passes an access rule (public rules pass without a character). */
  allows(source: number, rule: AccessRule): boolean {
    if (isPublic(rule)) return true;
    const info = infos.get(source);
    return (
      info !== undefined &&
      decideAccess(rule, info.jobs, info.gangs, info.dutyJob)
    );
  },

  /** The character's name, else the player's FiveM name. */
  name(source: number): string {
    return infos.get(source)?.name || GetPlayerName(String(source)) || "";
  },

  /** Whether the player has a character in the world (a bridge reported them). */
  loaded(source: number): boolean {
    return infos.has(source);
  },

  /** Runs after a player's info changed or they left their character. */
  onChange(listener: (source: number) => void): void {
    changeListeners.push(listener);
  },

  /** Runs when a player leaves their character (logout, switch, drop). */
  onUnload(listener: (source: number) => void): void {
    unloadListeners.push(listener);
  },

  /** How many of an item the player carries; null when no inventory is known (item rules do not apply then). */
  itemCount(source: number, item: string): number | null {
    if (!itemCounter) return null;
    try {
      const count = Number(itemCounter(source, item));
      return Number.isFinite(count) ? count : 0;
    } catch (error) {
      log.error(`the item counter failed for ${source} (${item})`, error);
      return null;
    }
  },

  /** Whether the player has the item; true when no inventory is known. */
  hasItem(source: number, item: string): boolean {
    const count = this.itemCount(source, item);
    return count === null || count > 0;
  },

  /** Whether a bridge reports item count changes (`itemCountChanged`); without them the voice checks on a timer. */
  reportsCounts(): boolean {
    return countsReported;
  },

  onCount(listener: (source: number, item: string, count: number) => void) {
    countListeners.push(listener);
  },

  /** Runs when a bridge starts or stops reporting item counts. */
  onCountingChange(listener: () => void): void {
    countingListeners.push(listener);
  },

  /** A usable item: the bridge registers it with the framework (now, or when a bridge arrives later). */
  registerUsableItem(item: string, handler: (source: number) => void): void {
    usable.set(item, handler);
    if (usableRegistrar) registerWithBridge(item);
  },

  /** False while the player is cuffed or down (the bridge's answer; without one: dead peds only). */
  handsFree(source: number): boolean {
    if (handsCheck) {
      try {
        return handsCheck(source) !== false;
      } catch (error) {
        log.error(`the hands check failed for ${source}`, error);
      }
    }
    const ped = GetPlayerPed(String(source));
    return !ped || GetEntityHealth(ped) > 0;
  },

  /** A notification on the player's screen (the client bridge draws it with the framework's notify). */
  notify(source: number, text: string, type: "info" | "success" | "error") {
    emitNet(`${GetCurrentResourceName()}:notify`, source, text, type);
  },
};

function registerWithBridge(item: string): void {
  try {
    usableRegistrar?.(item);
  } catch (error) {
    log.error(`the bridge could not register the usable item ${item}`, error);
  }
}

const fn = (value: unknown): Callback | null =>
  typeof value === "function" ? (value as Callback) : null;

// The contract (README "Framework bridge"). Called by bridge/*.lua and by framework adapters of other resources.
registerExport("setPlayerInfo", (source: unknown, info: unknown) => {
  const id = Number(source);
  if (!Number.isInteger(id) || id <= 0) return false;
  if (info === null || info === undefined) {
    if (infos.delete(id)) tell(unloadListeners, id);
    tell(changeListeners, id);
    return true;
  }
  const read = readInfo(info);
  if (!read || !GetPlayerName(String(id))) return false;
  infos.set(id, read);
  tell(changeListeners, id);
  return true;
});
registerExport("setItemCounter", (counter: unknown) => {
  itemCounter = fn(counter);
  return itemCounter !== null;
});
registerExport("setHandsCheck", (check: unknown) => {
  handsCheck = fn(check);
  return handsCheck !== null;
});
registerExport("setUsableItemRegistrar", (registrar: unknown) => {
  usableRegistrar = fn(registrar);
  if (usableRegistrar) for (const item of usable.keys()) registerWithBridge(item);
  return usableRegistrar !== null;
});
registerExport("useItem", (source: unknown, item: unknown) => {
  const id = Number(source);
  if (!Number.isInteger(id) || id <= 0 || typeof item !== "string") return;
  usable.get(item)?.(id);
});
registerExport("setReportsItemCounts", (on: unknown) => {
  if (countsReported === (on === true)) return;
  countsReported = on === true;
  for (const listener of countingListeners) listener();
});
registerExport(
  "itemCountChanged",
  (source: unknown, item: unknown, count: unknown) => {
    const id = Number(source);
    const n = Number(count);
    if (!Number.isInteger(id) || typeof item !== "string" || !Number.isFinite(n))
      return;
    for (const listener of countListeners) listener(id, item, n);
  },
);
