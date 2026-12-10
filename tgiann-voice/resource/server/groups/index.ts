import { bridge } from "lib/server";
import { content } from "../content";
import { retryAllHeld } from "../parked";
import { groups, players } from "../state";

// Locked frequencies are checked again when a bridge reports new jobs, duty, gangs or another character.
bridge.onChange((source) => groups.recheck(source));
content.onFrequencies(() => {
  for (const player of players.all()) groups.recheck(player.source);
  retryAllHeld();
});
