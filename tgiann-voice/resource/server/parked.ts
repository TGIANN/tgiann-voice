import { bridge } from "lib/server";
import { content } from "./content";
import { lacksRadio, noteRadioJoin } from "./radioItem";
import { groups } from "./state";

/**
 * Gives players their held frequencies back (`Groups` keeps them) once they may join: on every bridge report, span
 * change, settings change and radio item count report. The item rule is asked last, only for a player with a frequency
 * they may join. For a player a bridge knows, what the access rules refuse is refused, not unknown: forgotten, so a
 * later job change does not pull them onto it. What waits only for the radio item stays (an inventory can load after
 * the report) and comes back when a radio is counted.
 */
export function retryHeld(source: number): void {
  const joinable = groups.joinableHeld(source);
  const noRadio = joinable.length > 0 && lacksRadio(source);
  if (joinable.length > 0 && !noRadio)
    for (const channel of groups.restoreHeld(source, joinable))
      noteRadioJoin(source, channel);
  if (bridge.loaded(source)) groups.keepHeld(source, noRadio ? joinable : []);
}

export function retryAllHeld(): void {
  for (const source of groups.holders()) retryHeld(source);
}

bridge.onChange(retryHeld);
bridge.onCount((source, item, count) => {
  if (item === "radio" && count > 0) retryHeld(source);
});
content.onSettings(retryAllHeld);
