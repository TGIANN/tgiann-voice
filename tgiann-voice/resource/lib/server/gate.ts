import { createLogger, logSafe, previewJson } from "../shared";
import { RateLimit, SourceLock } from "./rateLimit";

const log = createLogger(GetCurrentResourceName());

/**
 * A check a player must pass before a net event or callback runs: `true` passes, `false` refuses quietly,
 * a string refuses and is logged as the reason.
 */
export type Guard = (source: number) => boolean | string;

/** Options of every client input (net event or callback). */
export interface ClientInputOptions {
  /** Run in order; the first that does not pass refuses the call. */
  guards?: Guard[];
  /** At most `count` calls per player inside `windowMs` (events default 10 per second, callbacks 20). */
  rate?: { count: number; windowMs: number };
  /** One call at a time per player: a second one while the first still runs is dropped (async writes). */
  lock?: boolean;
}

/** Options of an input whose handler takes arguments: `args` turns the raw ones into checked values (`null` refuses). */
export interface ParsedInputOptions<
  A extends readonly unknown[],
> extends ClientInputOptions {
  args: (raw: unknown[]) => A | null;
}

/** One refusal line per player and input in this window; the refusals in between are counted into the next line. */
const REFUSAL_LOG_MS = 10_000;

/** Every gate of this resource; one playerDropped listener frees them all (one listener per gate trips Node's limit). */
const gates = new Set<{ release(source: number): void }>();
on("playerDropped", () => {
  const source = Number(globalThis.source);
  for (const gate of gates) gate.release(source);
});

/**
 * The checks every client input passes, in this order: a real player sent it (not the resource itself), rate,
 * guards, arguments. Refusals with a reason (and rate-limit refusals) are logged with the player and the input's name,
 * at most one line per player per 10 s.
 */
export class ClientGate<A extends readonly unknown[]> {
  private readonly limit: RateLimit;
  private readonly lock: SourceLock | null;
  /** Per player: when the last refusal was logged and how many were skipped since. */
  private readonly refusals = new Map<
    number,
    { at: number; skipped: number }
  >();

  constructor(
    private readonly name: string,
    private readonly options: ClientInputOptions & {
      args?: (raw: unknown[]) => A | null;
    },
    defaultRate: number,
  ) {
    this.limit = new RateLimit(
      options.rate?.count ?? defaultRate,
      options.rate?.windowMs ?? 1_000,
    );
    this.lock = options.lock ? new SourceLock() : null;
    gates.add(this);
  }

  /** The checked arguments, or null when the call must not run. */
  check(source: number, raw: unknown[]): A | null {
    // A local emit of the same name has no player source.
    if (!(source > 0) || !GetPlayerName(String(source))) return null;
    if (!this.limit.take(source)) {
      this.refuse(source, "rate limit");
      return null;
    }
    for (const guard of this.options.guards ?? []) {
      const verdict = guard(source);
      if (verdict === true) continue;
      if (typeof verdict === "string") this.refuse(source, verdict);
      return null;
    }
    if (!this.options.args) return [] as unknown as A;
    const args = this.options.args(raw);
    if (args === null)
      this.refuse(
        source,
        () => `invalid arguments ${logSafe(previewJson(raw, 200), 200)}`,
      );
    return args;
  }

  /** Runs `task` under the per-player lock when the input has one; `busy` when another call still runs. */
  run<T, B>(
    source: number,
    busy: B,
    task: () => Promise<T> | T,
  ): Promise<T | B> {
    return this.lock
      ? this.lock.run(source, busy, async () => task())
      : Promise.resolve(task());
  }

  release(source: number): void {
    this.limit.release(source);
    this.lock?.release(source);
    this.refusals.delete(source);
  }

  /** Logs a refusal, at most one line per player per window (a hostile client firing every input stays readable). */
  private refuse(source: number, reason: string | (() => string)): void {
    const now = GetGameTimer();
    const last = this.refusals.get(source);
    if (last && now - last.at < REFUSAL_LOG_MS) {
      last.skipped++;
      return;
    }
    const more = last?.skipped ? ` (+${last.skipped} more refused)` : "";
    this.refusals.set(source, { at: now, skipped: 0 });
    log.warn(
      `${this.name} refused for ${GetPlayerName(String(source))} (${source}): ${typeof reason === "string" ? reason : reason()}${more}`,
    );
  }
}
