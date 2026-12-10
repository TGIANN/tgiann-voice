import { GlobalKey, registerExport } from "lib/server";
import { createLogger, isRecord, num, readRecords } from "lib/shared";
import {
  CONFIG_KEY,
  parseConfig,
  readChannelRows,
  readConfigFiles,
  type ConfigData,
} from "common/config";
import { frequencyOf, readFrequency, type Frequency } from "common/frequency";
import { ResourceName } from "common";
import { readSettings, type Settings } from "common/settings";
import { applyConvars } from "./convars";

const log = createLogger(ResourceName);
const configKey = new GlobalKey(CONFIG_KEY, parseConfig);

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
 * default), replaced by a framework panel through `setConfig`. Published in GlobalState for the clients.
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
    this.data = { settings: applyConvars(files.settings), channels: files.channels };
    this.settings = readSettings(this.data.settings);
    this.frequencies = readChannels(this.data.channels);
    configKey.set(this.data);
  }

  /** Replaces the settings (all or some keys) and / or the frequency spans, for every player at once. */
  set(next: { settings?: Record<string, unknown>; channels?: unknown }): void {
    const old = this.settings;
    this.data = {
      settings: next.settings ? { ...this.data.settings, ...next.settings } : this.data.settings,
      channels: next.channels === undefined ? this.data.channels : readChannelRows(next.channels),
    };
    configKey.set(this.data);
    if (next.settings) {
      this.settings = readSettings(this.data.settings);
      for (const listener of this.settingsListeners) listener(this.settings, old);
    }
    if (next.channels !== undefined) {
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
registerExport("getConfig", () => configKey.get() ?? null);
