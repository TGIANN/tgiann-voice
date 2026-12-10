import { GlobalKey, isResourceStarted } from "lib/server";
import { createLogger } from "lib/shared";
import { KEYS, ResourceName } from "common";
import {
  parseTakeover,
  TAKEOVER_KINDS,
  type Takeover,
  type TakeoverKind,
} from "common/takeover";

const log = createLogger(ResourceName);
const key = new GlobalKey(KEYS.takeover, parseTakeover);

const MESSAGES: Record<TakeoverKind, string> = {
  radio: "brings its own radio effect",
  phone: "brings its own phone effect",
  radioItem: "owns the radio item",
};

/**
 * Scripts that bring their own radio / phone effect or own the `radio` item (exports `useOwnEffect`,
 * `useOwnRadioItem`). A kind is taken while any of its owners holds it; an owner goes when it gives the kind back or
 * stops. Kept in GlobalState, so a restart of tgiann-voice keeps them (owners that no longer run are dropped at
 * start). Clients read the effects from GlobalState and never create a submix that is taken over.
 */
class Takeovers {
  private current: Takeover;
  private readonly listeners: Array<(kind: TakeoverKind) => void> = [];

  constructor() {
    const kept = key.get();
    const alive = (names: string[] | undefined) =>
      (names ?? []).filter((name) => isResourceStarted(name));
    this.current = {
      radio: alive(kept?.radio),
      phone: alive(kept?.phone),
      radioItem: alive(kept?.radioItem),
    };
    key.set(this.current);
    on("onResourceStop", (resource: string) => {
      if (resource === ResourceName) return;
      for (const kind of TAKEOVER_KINDS) this.release(kind, resource);
    });
  }

  /** Whether a script holds the kind. */
  taken(kind: TakeoverKind): boolean {
    return this.current[kind].length > 0;
  }

  /** `owner` takes the kind over (several may hold it at once). */
  take(kind: TakeoverKind, owner: string): void {
    if (this.current[kind].includes(owner)) return;
    this.update(kind, [...this.current[kind], owner]);
    log.info(`${owner} ${MESSAGES[kind]}`);
  }

  /** `owner` gives the kind back. */
  release(kind: TakeoverKind, owner: string): void {
    if (!this.current[kind].includes(owner)) return;
    this.update(
      kind,
      this.current[kind].filter((name) => name !== owner),
    );
  }

  onChange(listener: (kind: TakeoverKind) => void): void {
    this.listeners.push(listener);
  }

  private update(kind: TakeoverKind, owners: string[]): void {
    const wasTaken = this.taken(kind);
    this.current = { ...this.current, [kind]: owners };
    key.set(this.current);
    if (wasTaken !== this.taken(kind))
      for (const listener of this.listeners) listener(kind);
  }
}

export const takeovers = new Takeovers();
