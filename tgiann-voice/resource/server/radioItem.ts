import { bridge, every, PlayerMap } from "lib/server";
import { Locale } from "common";
import { EVENTS } from "common/voice";
import { content } from "./content";
import { groups, players } from "./state";

/**
 * The `radio` item: using it opens the frequency dialog on the client,
 * which asks through the usual radio request (the server checks access as for any script). Not registered when
 * another radio script that owns the item is installed (it may start after tgiann-voice), and the item rule is off while
 * one runs.
 */
const OTHER_RADIOS = [
  "qb-radio",
  "ps-radio",
  "tgiann-radio",
  "tgiann-radio-v2",
];
const running = (name: string) => {
  const state = GetResourceState(name);
  return state === "started" || state === "starting";
};

/** tgiann-voice owns the radio item: no other radio script is installed (checked once: the usable item is registered once). */
const owned = !OTHER_RADIOS.some(
  (name) => GetResourceState(name) !== "missing",
);

/**
 * With the `radioItem` setting on, a player's own radio requests need a `radio` in their inventory (checked on the
 * server; script joins through the exports are not asked).
 */
export function lacksRadio(source: number): boolean {
  const { radio, radioItem } = content.settings;
  return (
    owned &&
    radio &&
    radioItem &&
    !OTHER_RADIOS.some(running) &&
    !bridge.hasItem(source, "radio")
  );
}

/**
 * Players whose own request put them on a frequency while the item rule was on. A radio taken away (robbed, stashed)
 * takes them off, even if they never press talk again: at once on a bridge's item count report, else within 10 s
 * (each second a tenth of them is checked). Script joins through the exports are not watched; leaving every
 * frequency ends the watch.
 */
const tuned = new PlayerMap<true>({ onDrop: () => refresh() });

/** A watched player who no longer has a radio leaves every frequency. */
function check(source: number): void {
  if (!lacksRadio(source)) return;
  tuned.delete(source);
  groups.setRadio(source, 0);
  bridge.notify(source, Locale("NOTIFY_RADIO_LEFT"), "info");
}

/** The watched players still to check in this 10 s round. */
let round: number[] = [];

const sweep = every(
  1_000,
  () => {
    const { radio, radioItem } = content.settings;
    // The rule is off (settings, or another radio script now runs): nobody to watch.
    if (!radio || !radioItem || OTHER_RADIOS.some(running)) tuned.clear();
    if (round.length === 0) round = Array.from(tuned.keys());
    // a tenth each second: everyone within 10 s, no spike on a full server
    const batch = Math.ceil(tuned.size / 10);
    for (let i = 0; i < batch; i++) {
      const source = round.pop();
      if (source === undefined) break;
      if (tuned.has(source)) check(source);
    }
    refresh();
  },
  { active: false, name: "radio item sweep (inventory without count events)" },
);

/** Whether a bridge reports item counts; asked again when that changes. */
let counted = bridge.reportsCounts();

/** The sweep runs only while someone is watched and the inventory does not report counts. */
function refresh(): void {
  const on = tuned.size > 0 && !counted;
  if (!on) round = [];
  sweep.set(on);
}

bridge.onCountingChange(() => {
  counted = bridge.reportsCounts();
  refresh();
});

bridge.onCount((source, item, count) => {
  if (item === "radio" && count === 0 && tuned.has(source)) check(source);
});

groups.onRadioLeft((source) => {
  if (!tuned.has(source)) return;
  tuned.delete(source);
  refresh();
});

/**
 * A player's own join passed the item rule: watched until they leave every frequency or lose the radio. Only once they
 * are on `channel`: a refused join leaves no watch behind (it could later kick a script join).
 */
export function noteRadioJoin(source: number, channel: number): void {
  if (!owned || !content.settings.radioItem) return;
  if (!players.get(source)?.radios.has(channel)) return;
  tuned.set(source, true);
  refresh();
}

if (owned)
  bridge.registerUsableItem("radio", (source) => {
    const { radio, radioItem } = content.settings;
    if (radio && radioItem) emitNet(EVENTS.openRadio, source);
  });
