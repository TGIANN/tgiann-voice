import { bridge } from "lib/server";
import { content } from "./content";
import { lacksRadio, noteRadioJoin } from "./radioItem";
import { groups } from "./state";

/**
 * Gives players their held frequencies back (`Groups` keeps them) once they may join: on every bridge report, span
 * change and settings change. The item rule is asked last, only for a player with a frequency they may join.
 */
export function retryHeld(source: number): void {
  const joinable = groups.joinableHeld(source);
  if (joinable.length === 0 || lacksRadio(source)) return;
  for (const channel of groups.restoreHeld(source, joinable))
    noteRadioJoin(source, channel);
}

export function retryAllHeld(): void {
  for (const source of groups.holders()) retryHeld(source);
}

bridge.onChange(retryHeld);
content.onSettings(retryAllHeld);
