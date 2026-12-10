import { TOKO } from "common/toko";

/** At most one timed list per this many ms (the server takes 20 a second, membership requests flush besides). */
const EVERY_MS = 100;

/**
 * Removes of channels this client does not hear: the server decides them, because only it knows joins still on the
 * way. They reach the server in the order they were asked: every frequency or call request sends them first, and a
 * later ask for the same number replaces its remove.
 */
class Removes {
  private readonly pending = new Set<number>();
  private queued = false;
  private nextSend = 0;

  add(channel: number): void {
    this.pending.add(channel);
    if (this.queued) return;
    this.queued = true;
    setTimeout(
      () => this.sendTimed(),
      Math.max(0, this.nextSend - GetGameTimer()),
    );
  }

  /** A later ask for this number wins over its remove. */
  drop(channel: number): void {
    this.pending.delete(channel);
  }

  /** Sends every remove still waiting; called right before a frequency or call request goes out. */
  flush(): void {
    while (this.pending.size > 0) this.sendList();
  }

  private sendTimed(): void {
    this.queued = false;
    if (this.pending.size === 0) return;
    this.sendList();
    this.nextSend = GetGameTimer() + EVERY_MS;
    if (this.pending.size > 0) {
      this.queued = true;
      setTimeout(() => this.sendTimed(), EVERY_MS);
    }
  }

  private sendList(): void {
    const list: number[] = [];
    for (const channel of this.pending) {
      if (list.length === TOKO.maxRemoves) break;
      this.pending.delete(channel);
      list.push(channel);
    }
    emitNet(TOKO.removes, list);
  }
}

export const removes = new Removes();
