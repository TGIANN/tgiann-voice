import { GlobalGroup, registerExport } from "lib/server";
import { createLogger, isRecord, num, readRecords } from "lib/shared";
import {
  CHANNEL_PREFIX,
  parseChannel,
  parseSetting,
  readChannelRows,
  readConfigFiles,
  SETTING_PREFIX,
  type ConfigData,
} from "common/config";
import { frequencyOf, readFrequency, type Frequency } from "common/frequency";
import { ResourceName } from "common";
import { readSettings, type Settings } from "common/settings";
import { applyConvars } from "./convars";

const log = createLogger(ResourceName);
const settingKeys = new GlobalGroup(SETTING_PREFIX, parseSetting);
const channelKeys = new GlobalGroup(CHANNEL_PREFIX, parseChannel);

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/** Sets the keys of `next` that differ and clears those it lacks (also keys left from an earlier run). */
function publish<T>(group: GlobalGroup<T>, next: Record<string, T>): void {
  for (const id of Array.from(group.ids()))
    if (!(id in next) && group.get(id) !== undefined) group.set(id, undefined);
  for (const [id, value] of Object.entries(next))
    if (!same(group.get(id), value)) group.set(id, value);
}

/** Every setting as the server runs it (checked and with defaults), so other scripts can read the keys as they are. */
const published = (settings: Settings): Record<string, unknown> =>
  Object.fromEntries(Object.entries(settings));

/** A frequency span whose `from` is above its `to` is left out (and logged). */
function readChannels(rows: ConfigData["channels"]): Map<string, Frequency> {
  const valid: Record<string, Record<string, unknown>> = {};
  for (const [id, row] of Object.entries(rows)) {
    if (num(row.from, 0) > num(row.to, 0)) {
      log.warn(`channels.json "${id}": from is above to, left out`);
      continue;
    }
    valid[id] = row;
  }
  return readRecords(valid, readFrequency);
}

/**
 * The config the server runs with: the data files (pma-voice's cfg convars fill settings the file leaves at their
 * default), replaced by another resource through `setConfig`. Published in GlobalState for the clients, one key per
 * setting and per frequency span, so a change sends only what changed.
 */
class Content {
  private data: ConfigData;
  settings: Settings;
  frequencies: Map<string, Frequency>;
  private readonly settingsListeners: Array<
    (next: Settings, old: Settings) => void
  > = [];
  private readonly frequencyListeners: Array<() => void> = [];

  constructor() {
    const files = readConfigFiles();
    this.data = {
      settings: applyConvars(files.settings),
      channels: files.channels,
    };
    this.settings = readSettings(this.data.settings);
    this.frequencies = readChannels(this.data.channels);
    publish(settingKeys, published(this.settings));
    publish(channelKeys, this.data.channels);
  }

  /** The settings and frequency spans the server runs with. */
  get config(): ConfigData {
    return this.data;
  }

  /** Replaces the settings (all or some keys) and / or the frequency spans (all of them; nil keeps them), for every player at once. */
  set(next: { settings?: Record<string, unknown>; channels?: unknown }): void {
    const old = this.settings;
    // Lua nil arrives as undefined, JSON null as null: both keep the spans
    const channels = next.channels ?? undefined;
    this.data = {
      settings: next.settings
        ? { ...this.data.settings, ...next.settings }
        : this.data.settings,
      channels:
        channels === undefined ? this.data.channels : readChannelRows(channels),
    };
    if (channels !== undefined) publish(channelKeys, this.data.channels);
    if (next.settings) {
      this.settings = readSettings(this.data.settings);
      publish(settingKeys, published(this.settings));
      for (const listener of this.settingsListeners)
        listener(this.settings, old);
    }
    if (channels !== undefined) {
      this.frequencies = readChannels(this.data.channels);
      for (const listener of this.frequencyListeners) listener();
    }
  }

  onSettings(listener: (next: Settings, old: Settings) => void): void {
    this.settingsListeners.push(listener);
  }

  onFrequencies(listener: () => void): void {
    this.frequencyListeners.push(listener);
  }

  /** The frequency span covering a channel, if any. */
  frequencyOf(channel: number): Frequency | undefined {
    return frequencyOf(this.frequencies.values(), channel);
  }
}

export const content = new Content();

registerExport("setConfig", (value: unknown) => {
  if (!isRecord(value)) return false;
  content.set({
    settings: isRecord(value.settings) ? value.settings : undefined,
    channels: value.channels,
  });
  return true;
});
registerExport("getConfig", () => content.config);
