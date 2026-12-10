import { bridge, PlayerMap } from "lib/server";
import { checks } from "./checks";
import { content } from "./content";
import { lacksRadio, noteRadioJoin } from "./radioItem";
import { groups, players } from "./state";

/**
 * A frequency a player had but may not be on yet: kept over a restart of tgiann-voice until a bridge reports the
 * player, or taken while no bridge knew who they are (their framework stopped, they left their character). It comes
 * back once the player may join it (a report, new spans or settings) and is forgotten when they drop. A player the
 * bridge knows who loses access to a frequency is not parked: that is a real refusal.
 */
const parked = new PlayerMap<number>();

/** Puts a player on a frequency when they may join it now; false when refused. */
function restore(source: number, radio: number): boolean {
  if (!content.settings.radio || !players.get(source)) return false;
  if (lacksRadio(source) || !checks.canJoinRadio(source, radio)) return false;
  groups.setRadio(source, radio);
  noteRadioJoin(source, radio);
  return true;
}

function retry(source: number): void {
  const radio = parked.get(source);
  if (radio !== undefined && restore(source, radio)) parked.delete(source);
}

export const parking = {
  /** Puts the player on `radio` now if they may, else keeps it for later. */
  restoreOrPark(source: number, radio: number): void {
    if (!restore(source, radio)) parked.set(source, radio);
  },
  /** Keeps a frequency the player just had to leave while no bridge knows them. */
  park(source: number, radio: number): void {
    parked.set(source, radio);
  },
  /** Tries every parked frequency again (spans or settings changed). */
  retryAll(): void {
    for (const source of Array.from(parked.keys())) retry(source);
  },
};

bridge.onChange(retry);
content.onSettings(() => parking.retryAll());
