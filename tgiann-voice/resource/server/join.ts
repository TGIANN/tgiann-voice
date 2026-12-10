import { bridge, eventSource } from "lib/server";
import { retryHeld } from "./parked";
import { callBag, proximityBag, radioBag } from "./players";
import { groups, mutes, players, speakers } from "./state";

/** Places a player and puts back what they had (a restart of tgiann-voice keeps the bags). */
function join(source: number): void {
  const mode = proximityBag.get(source)?.index;
  const radio = radioBag.get(source) ?? 0;
  const call = callBag.get(source) ?? 0;
  players.join(source);
  mutes.join(source);
  if (mode !== undefined) players.setMode(source, mode);
  // A public frequency comes back now; a locked one may need the player's jobs or the spans, which come later. A
  // player a bridge already knows and who may not join it lost it, as on a recheck.
  if (radio > 0) {
    groups.hold(source, [radio], radio);
    retryHeld(source);
    if (bridge.loaded(source)) groups.forgetHeld(source);
  }
  if (call > 0) groups.setCall(source, call);
}

for (const id of getPlayers()) join(Number(id));

on("playerJoining", () => join(eventSource()));
// The voice stores are lib PlayerMaps; a drop turns the speaker off first, then leaves frequencies and the call.
players.onDrop((player) => {
  speakers.drop(player);
  groups.drop(player);
});
