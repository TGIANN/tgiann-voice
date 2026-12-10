import { bridge } from "lib/server";
import { content } from "./content";
import { lacksRadio, noteRadioJoin } from "./radioItem";
import { groups } from "./state";

/**
 * Gives players their held frequencies back (`Groups` keeps them) once they may join: on every bridge report (duty
 * included), span change, settings change and radio item count report. The item rule is asked last, only for a player
 * with a frequency they may join. For a player a bridge knows, a frequency their jobs and gangs do not pass is
 * refused, not unknown: forgotten, so a later job change does not pull them onto it. One that waits for their duty or
 * the radio item (an inventory can load after the report) stays.
 */
export function retryHeld(source: number): void {
  const joinable = groups.joinableHeld(source);
  if (joinable.length > 0 && !lacksRadio(source))
    for (const channel of groups.restoreHeld(source, joinable))
      noteRadioJoin(source, channel);
  if (bridge.loaded(source)) groups.keepMemberHeld(source);
}

export function retryAllHeld(): void {
  for (const source of groups.holders()) retryHeld(source);
}

bridge.onChange(retryHeld);
bridge.onCount((source, item, count) => {
  if (item === "radio" && count > 0) retryHeld(source);
});
content.onSettings(retryAllHeld);
