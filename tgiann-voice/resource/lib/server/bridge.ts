import {
  createLogger,
  decideAccess,
  isPublic,
  isRecord,
  type AccessRule,
} from "../shared";
import { caller } from "../fivem/byResource";
import { registerExport } from "../fivem/exports";
import { onDropped } from "./players";

/**
 * The framework side of tgiann-voice, fed from outside through server exports: a bridge (`bridge/*.lua` for ESX, QB,
 * Qbox, another resource's adapter, or a server's own file) tells who a player is, counts items and answers whether their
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
/** A function another resource gave through an export, with that resource: its stop takes the function back. */
interface Hook {
  fn: Callback;
  owner: string;
}

const infos = new Map<number, PlayerInfo>();
/** The resource that reported each player (its stop unloads them). */
const infoOwners = new Map<number, string>();
const changeListeners: Array<(source: number) => void> = [];
const unloadListeners: Array<(source: number) => void> = [];
const countListeners: Array<
  (source: number, item: string, count: number) => void
> = [];
const countingListeners: Array<() => void> = [];
let itemCounter: Hook | null = null;
let itemMover: Hook | null = null;
let handsCheck: Hook | null = null;
let usableRegistrar: Hook | null = null;
let countsReported: string | null = null;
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
      typeof value.dutyJob === "string" && value.dutyJob ? value.dutyJob : null,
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

function unload(source: number): void {
  infoOwners.delete(source);
  if (infos.delete(source)) tell(unloadListeners, source);
}

/** Every player's info goes with them. */
onDropped(unload);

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

  /**
   * How many of an item the player carries; null when that is unknown (no inventory, an item the server does not
   * define, an inventory that cannot answer): item rules do not apply then.
   */
  itemCount(source: number, item: string): number | null {
    if (!itemCounter) return null;
    try {
      // Lua nil arrives as undefined
      const raw = itemCounter.fn(source, item);
      if (raw === null || raw === undefined) return null;
      const count = Number(raw);
      return Number.isFinite(count) ? count : null;
    } catch (error) {
      log.error(`the item counter failed for ${source} (${item})`, error);
      return null;
    }
  },

  /**
   * Gives (`delta` > 0) or takes (`delta` < 0) items; true only when the inventory did it (a full inventory, a missing
   * item or no inventory bridge is false). Awaited: a Lua mover whose inventory call yields answers with a Promise.
   */
  async moveItem(
    source: number,
    item: string,
    delta: number,
  ): Promise<boolean> {
    if (!itemMover || delta === 0) return false;
    try {
      return (await itemMover.fn(source, item, delta)) === true;
    } catch (error) {
      log.error(`the item mover failed for ${source} (${item})`, error);
      return false;
    }
  },

  /** Whether a bridge can give and take items (`setItemMover`). */
  movesItems(): boolean {
    return itemMover !== null;
  },

  /** Whether the player has the item; true when no inventory is known. */
  hasItem(source: number, item: string): boolean {
    const count = this.itemCount(source, item);
    return count === null || count > 0;
  },

  /** Whether a bridge reports item count changes (`itemCountChanged`); without them the voice checks on a timer. */
  reportsCounts(): boolean {
    return countsReported !== null;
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

  /** Its use does nothing any more and a later bridge does not register it (the framework keeps what it has until it restarts). */
  unregisterUsableItem(item: string): void {
    usable.delete(item);
  },

  /** False while the player is cuffed or down (the bridge's answer; without one: dead peds only). */
  handsFree(source: number): boolean {
    if (handsCheck) {
      try {
        return handsCheck.fn(source) !== false;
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
    usableRegistrar?.fn(item);
  } catch (error) {
    log.error(`the bridge could not register the usable item ${item}`, error);
  }
}

const hook = (value: unknown): Hook | null =>
  typeof value === "function"
    ? { fn: value as Callback, owner: caller() }
    : null;

function setCounting(owner: string | null): void {
  if (countsReported === owner) return;
  countsReported = owner;
  for (const listener of countingListeners) listener();
}

// What a stopped resource gave goes with it (its functions are dead references now). On tgiann-voice's own stop
// everything goes anyway, and the player bags the next start restores from must stay as they are.
on("onResourceStop", (resource: string) => {
  if (resource === GetCurrentResourceName()) return;
  if (itemCounter?.owner === resource) itemCounter = null;
  if (itemMover?.owner === resource) itemMover = null;
  if (handsCheck?.owner === resource) handsCheck = null;
  if (usableRegistrar?.owner === resource) usableRegistrar = null;
  if (countsReported === resource) setCounting(null);
  for (const [source, owner] of Array.from(infoOwners))
    if (owner === resource) {
      unload(source);
      tell(changeListeners, source);
    }
});

// The contract (README "Framework bridge"). Called by bridge/*.lua and by framework adapters of other resources.
registerExport("setPlayerInfo", (source: unknown, info: unknown) => {
  const id = Number(source);
  if (!Number.isInteger(id) || id <= 0) return false;
  if (info === null || info === undefined) {
    unload(id);
    tell(changeListeners, id);
    return true;
  }
  const read = readInfo(info);
  if (!read || !GetPlayerName(String(id))) return false;
  infos.set(id, read);
  infoOwners.set(id, caller());
  tell(changeListeners, id);
  return true;
});
registerExport("setItemCounter", (counter: unknown) => {
  itemCounter = hook(counter);
  return itemCounter !== null;
});
registerExport("setItemMover", (mover: unknown) => {
  itemMover = hook(mover);
  return itemMover !== null;
});
registerExport("setHandsCheck", (check: unknown) => {
  handsCheck = hook(check);
  return handsCheck !== null;
});
registerExport("setUsableItemRegistrar", (registrar: unknown) => {
  usableRegistrar = hook(registrar);
  if (usableRegistrar)
    for (const item of usable.keys()) registerWithBridge(item);
  return usableRegistrar !== null;
});
registerExport("useItem", (source: unknown, item: unknown) => {
  const id = Number(source);
  if (!Number.isInteger(id) || id <= 0 || typeof item !== "string") return;
  usable.get(item)?.(id);
});
registerExport("setReportsItemCounts", (reports: unknown) => {
  setCounting(reports === true ? caller() : null);
});
registerExport(
  "itemCountChanged",
  (source: unknown, item: unknown, count: unknown) => {
    const id = Number(source);
    const n = Number(count);
    if (
      !Number.isInteger(id) ||
      typeof item !== "string" ||
      !Number.isFinite(n)
    )
      return;
    for (const listener of countListeners) listener(id, item, n);
  },
);
