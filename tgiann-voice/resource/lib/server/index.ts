/** Server helpers (from @aicore8/lib, GPL-3.0, TGIANN; cut down for tgiann-voice, framework calls through `bridge`). */
import { createLogger } from "../shared";

export * from "../fivem";
export { GlobalKey, PlayerState } from "./state";
export { Cooldowns, PlayerMap } from "./players";
export { onClientEvent } from "./netEvent";
export { bridge, type PlayerInfo } from "./bridge";

const log = createLogger(GetCurrentResourceName());

/** The source of the event being handled (read before the first `await`). */
export function eventSource(): number {
  return Number(globalThis.source);
}

/** Players within `radius` metres of a player, that player included (every player measured: for 1 s timers). */
export function playersNear(source: number, radius: number): number[] {
  const ped = GetPlayerPed(String(source));
  if (!ped) return [];
  const [x = 0, y = 0, z = 0] = GetEntityCoords(ped);
  const max = radius * radius;
  const out: number[] = [];
  for (const id of getPlayers()) {
    const other = GetPlayerPed(id);
    if (!other) continue;
    const [ox = 0, oy = 0, oz = 0] = GetEntityCoords(other);
    const dx = ox - x;
    const dy = oy - y;
    const dz = oz - z;
    if (dx * dx + dy * dy + dz * dz <= max) out.push(Number(id));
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
  on("onPlayerBucketChange", (player: unknown, bucket: unknown, old: unknown) => {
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
  });
}
