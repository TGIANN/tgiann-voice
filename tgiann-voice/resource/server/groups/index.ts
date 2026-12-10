import { bridge } from "lib/server";
import { content } from "../content";
import { parking } from "../parked";
import { groups, players } from "../state";

/** Leaves the frequencies a player may not be on; one left while no bridge knows them waits for their report. */
function recheck(source: number): void {
  const left = groups.recheck(source);
  if (left !== 0 && !bridge.loaded(source)) parking.park(source, left);
}

// Locked frequencies are checked again when a bridge reports new jobs, duty, gangs or another character.
bridge.onChange(recheck);
content.onFrequencies(() => {
  for (const player of players.all()) recheck(player.source);
  parking.retryAll();
});
