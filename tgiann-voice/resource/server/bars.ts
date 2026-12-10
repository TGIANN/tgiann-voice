import { PlayerMap } from "lib/server";
import { FULL_BARS, type SignalKind } from "common/signal";

/** Every measured player's bars per kind; a player not in it has full bars. Written by `signal.ts` only. */
export const playerBars = new PlayerMap<Record<SignalKind, number>>();

export const barsOf = (source: number, kind: SignalKind): number =>
  playerBars.get(source)?.[kind] ?? FULL_BARS;

/** No signal for this kind: the player is out of coverage or inside a jammer. */
export const cutOff = (source: number, kind: SignalKind): boolean =>
  barsOf(source, kind) === 0;
