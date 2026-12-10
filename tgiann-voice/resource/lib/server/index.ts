/** Server helpers; framework calls go through `bridge`. */
import { createLogger } from "../shared";

export * from "../fivem";
export { GlobalGroup, GlobalKey, PlayerState } from "./state";
export { Cooldowns, PlayerMap } from "./players";
export { onClientEvent } from "./netEvent";
export { SharedRate } from "./gate";
export { bridge, type PlayerInfo } from "./bridge";

const log = createLogger(GetCurrentResourceName());

/** The source of the event being handled (read before the first `await`). */
export function eventSource(): number {
  return Number(globalThis.source);
}

type Position = readonly [number, number, number];

/** Every player's position, read once (two natives a player) for a pass that measures many distances. */
export function playerPositions(): Map<number, Position> {
  const out = new Map<number, Position>();
  for (const id of getPlayers()) {
    const ped = GetPlayerPed(id);
    if (!ped) continue;
    const [x = 0, y = 0, z = 0] = GetEntityCoords(ped);
    out.set(Number(id), [x, y, z]);
  }
  return out;
}

/** Players within `radius` metres of a player, that player included, from one `playerPositions()` read. */
export function playersNear(
  positions: ReadonlyMap<number, Position>,
  source: number,
  radius: number,
): number[] {
  const at = positions.get(source);
  if (!at) return [];
  const max = radius * radius;
  const out: number[] = [];
  for (const [id, [x, y, z]] of positions) {
    const dx = x - at[0];
    const dy = y - at[1];
    const dz = z - at[2];
    if (dx * dx + dy * dy + dz * dz <= max) out.push(id);
  }
  return out;
}

type BucketHandler = (source: number, bucket: number, old: number) => void;
const bucketHandlers = new Set<BucketHandler>();

/** Routing bucket moves of players, from the engine's `onPlayerBucketChange` (no polling). */
export const buckets = {
  onPlayerChange(handler: BucketHandler): () => void {
    if (bucketHandlers.size === 0 && !listening) listen();
    bucketHandlers.add(handler);
    return () => bucketHandlers.delete(handler);
  },
};

let listening = false;
function listen(): void {
  listening = true;
  on(
    "onPlayerBucketChange",
    (player: unknown, bucket: unknown, old: unknown) => {
      const source = Number(player);
      if (!Number.isInteger(source) || typeof bucket !== "number") return;
      const previous = typeof old === "number" ? old : 0;
      for (const handler of Array.from(bucketHandlers)) {
        try {
          handler(source, bucket, previous);
        } catch (error) {
          log.error("bucket change handler failed", error);
        }
      }
    },
  );
}
