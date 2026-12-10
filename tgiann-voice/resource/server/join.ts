import { bridge, eventSource, PlayerMap } from "lib/server";
import { checks } from "./checks";
import { callBag, proximityBag, radioBag } from "./players";
import { lacksRadio, noteRadioJoin } from "./radioItem";
import { groups, mutes, players, speakers } from "./state";

/**
 * Frequencies kept over a restart of tgiann-voice whose access or item rule refused them before the bridge reported
 * the player: tried once more at the player's first report.
 */
const pending = new PlayerMap<number>();

/** Puts a player back on a kept frequency when they may join it now; false when refused. */
function restoreRadio(source: number, radio: number): boolean {
  if (lacksRadio(source) || !checks.canJoinRadio(source, radio)) return false;
  groups.setRadio(source, radio);
  noteRadioJoin(source, radio);
  return true;
}

bridge.onChange((source) => {
  const radio = pending.get(source);
  if (radio === undefined) return;
  pending.delete(source);
  if (players.get(source)) restoreRadio(source, radio);
});

/** Places a player and puts back what they had (a restart of tgiann-voice keeps the bags). */
function join(source: number): void {
  const mode = proximityBag.get(source)?.index;
  const radio = radioBag.get(source) ?? 0;
  const call = callBag.get(source) ?? 0;
  players.join(source);
  mutes.join(source);
  if (mode !== undefined) players.setMode(source, mode);
  // A public frequency comes back now; a locked one may need the player's jobs, which the bridge reports later.
  if (radio > 0 && !restoreRadio(source, radio)) pending.set(source, radio);
  if (call > 0) groups.setCall(source, call, true);
}

for (const id of getPlayers()) join(Number(id));

on("playerJoining", () => join(eventSource()));
// The voice stores are lib PlayerMaps; a drop turns the speaker off first, then leaves frequencies and the call.
players.onDrop((player) => {
  speakers.drop(player);
  groups.drop(player);
});
