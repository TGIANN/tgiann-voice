import {
  GlobalGroup,
  GlobalKey,
  PlayerState,
  stateBoolean,
  stateString,
} from "lib/client";
import { createLogger, isRecord, readRecords } from "lib/shared";
import { KEYS, ResourceName } from "common";
import {
  CHANNEL_PREFIX,
  parseChannel,
  parseSetting,
  readConfigFiles,
  SETTING_PREFIX,
  type ConfigData,
} from "common/config";
import { parseBackend } from "common/backend";
import { readFrequency } from "common/frequency";
import { parseProximity } from "common/proximity";
import { readSettings, type Settings } from "common/settings";
import { parseTakeover } from "common/takeover";

export const log = createLogger(ResourceName);
export const backendKey = new GlobalKey(KEYS.backend, parseBackend);
export const takeoverKey = new GlobalKey(KEYS.takeover, parseTakeover);
export const proximityBag = new PlayerState(KEYS.proximity, parseProximity);
export const deadBag = new PlayerState(KEYS.dead, stateBoolean);
export const pmaDeadBag = new PlayerState(KEYS.isDead, stateBoolean);
export const submixBag = new PlayerState(KEYS.submix, stateString);
export const speakerBag = new PlayerState(KEYS.callSpeaker, stateBoolean);

/** The server's config (GlobalState: one key per setting and per span, set at its start and on each change). */
const settingKeys = new GlobalGroup(SETTING_PREFIX, parseSetting);
const channelKeys = new GlobalGroup(CHANNEL_PREFIX, parseChannel);
const files = readConfigFiles();

function values<T>(group: GlobalGroup<T>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const id of group.ids()) {
    const value = group.get(id);
    if (value !== undefined) out[id] = value;
  }
  return out;
}

/** The server's config once it published its settings, the data files until then. */
function config(): ConfigData {
  const settings = values(settingKeys);
  if (Object.keys(settings).length === 0) return files;
  return { settings, channels: values(channelKeys) };
}
const KVP = "tgiann-voice:prefs";

/** The player's own voice preferences (client KVP, versioned JSON). */
interface Prefs {
  v: 1;
  radio: number | null;
  phone: number | null;
  micClicks: boolean | null;
}

function loadPrefs(): Prefs {
  const empty: Prefs = { v: 1, radio: null, phone: null, micClicks: null };
  const raw = GetResourceKvpString(KVP);
  if (!raw) return empty;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.v !== 1) return empty;
    const pct = (v: unknown) =>
      typeof v === "number" && v >= 0 && v <= 100 ? v : null;
    return {
      v: 1,
      radio: pct(parsed.radio),
      phone: pct(parsed.phone),
      micClicks:
        typeof parsed.micClicks === "boolean" ? parsed.micClicks : null,
    };
  } catch (error) {
    log.warn("voice preferences were broken and are reset", error);
    return empty;
  }
}

/** What a phone loudspeaker adds for this client (server ids): whom to reach, whom to hear. */
export interface SpeakerAudio {
  send: number[];
  call: number[];
  speaker: number[];
}

/** Everything the client halves share: settings, preferences, frequencies, call, outside routing. */
class VoiceState {
  settings: Settings = readSettings(config().settings);
  frequencies = readRecords(config().channels, readFrequency);
  readonly prefs = loadPrefs();
  /** Members (server id -> talking) of every frequency this player hears. */
  readonly radios = new Map<number, Map<number, boolean>>();
  /** The frequency push-to-talk sends on (the server decides). */
  radioChannel = 0;
  readonly call = new Map<number, boolean>();
  callChannel = 0;
  speakerAudio: SpeakerAudio = { send: [], call: [], speaker: [] };
  radioPressed = false;
  /** Whether the radio is enabled for this player. */
  radioEnabled = true;
  /** Scripts that turned the radio off (`addRadioDisableBit`). */
  radioDisableBits = 0;
  /** Cycling the range is turned off by a script. */
  cycleBlocked = false;
  readonly mutedLocally = new Set<number>();
  /** A radio script that routes its own audio: its push-to-talk state and members. */
  externalRadioPressed = false;
  readonly externalRadio = new Set<number>();
  /** A phone script that routes calls itself: the players its call audio must reach. */
  readonly externalCall = new Set<number>();
  private readonly listeners: Array<() => void> = [];

  constructor() {
    // One setConfig changes several keys at once: applied once, on the next tick
    let pending = false;
    const changed = () => {
      if (pending) return;
      pending = true;
      setTimeout(() => {
        pending = false;
        const next = config();
        this.settings = readSettings(next.settings);
        this.frequencies = readRecords(next.channels, readFrequency);
        for (const listener of this.listeners) listener();
      }, 0);
    };
    settingKeys.onChange(changed);
    channelKeys.onChange(changed);
  }

  onSettings(listener: () => void): void {
    this.listeners.push(listener);
  }

  /** Members of the active frequency. */
  activeMembers(): ReadonlyMap<number, boolean> {
    return this.radios.get(this.radioChannel) ?? new Map();
  }

  /** Whether a player is on any frequency this client hears. */
  onAnyRadio(id: number): boolean {
    for (const members of this.radios.values())
      if (members.has(id)) return true;
    return false;
  }

  /** Radio and phone volume, 0-1: the player's choice, else the config's default. */
  volume(kind: "radio" | "phone"): number {
    const pref = this.prefs[kind];
    const pct =
      pref ??
      (kind === "radio"
        ? this.settings.radioVolume
        : this.settings.phoneVolume);
    return pct / 100;
  }

  micClicks(): boolean {
    return this.prefs.micClicks ?? this.settings.micClicks;
  }

  savePrefs(): void {
    SetResourceKvp(KVP, JSON.stringify(this.prefs));
  }
}

export const state = new VoiceState();
