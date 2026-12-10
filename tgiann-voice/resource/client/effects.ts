import { FULL_BARS } from "common/signal";
import { signal } from "./signal";
import { submixes } from "./submixes";
import { state, submixBag, takeoverKey } from "./state";

export type EffectKind = "radio" | "phone" | "speaker";

/** tgiann-voice's own submixes (created only when used, never when switched off or a script brings its own). */
const DEFAULTS = {
  radio: {
    name: "Radio",
    spec: { radioFx: true, slot: 0, intParams: { default: 1 }, output: 0 },
  },
  phone: {
    name: "Phone",
    spec: {
      radioFx: true,
      slot: 1,
      intParams: { default: 1 },
      params: { freq_low: 300, freq_hi: 6000 },
      output: 1,
    },
  },
  /** A voice at 1 bar: narrower and broken up (the radio filter's distortion). */
  weak: {
    name: "WeakSignal",
    spec: {
      radioFx: true,
      slot: 0,
      intParams: { default: 1 },
      params: {
        freq_low: 400,
        freq_hi: 2600,
        rm_mod_freq: 30,
        rm_mix: 0.35,
        fudge: 6,
      },
      output: 0,
    },
  },
} as const;

/**
 * What the receiving client does to a talker on radio or phone: a volume override and a submix (radio / phone filter).
 * These are Mumble natives; on Enhanced they work only with `sv_mumble` (FiveM has no other client voice API there).
 */
class Effects {
  enabled = false;
  /** Another script's submix id for the radio or the call effect. */
  private readonly overrides: { radio: number | null; phone: number | null } = {
    radio: null,
    phone: null,
  };
  /** Talkers whose effect is on now; talking again within 250 ms keeps the filter. */
  private readonly active = new Map<number, EffectKind>();
  /** Talkers this client gave a submix (radio / phone / weak signal filter): only those get theirs put back. */
  private readonly filtered = new Set<number>();

  setup(enabled: boolean): void {
    this.enabled = enabled;
    // Bars change the volume and filter of the voices already on.
    signal.onOwn(() => this.refresh());
    signal.onPeer((id) => this.refresh(id));
    // A talker's lasting effect (`submix` bag) applies while no radio / call effect is on them.
    submixBag.onChange((id) => {
      if (this.enabled && !this.active.has(id)) this.restore(id);
    });
  }

  setOverride(kind: "radio" | "phone", id: number): void {
    this.overrides[kind] = id >= 0 ? id : null;
  }

  /** The submix of a kind, -1 when it is off: switched off in the settings or a running script brings its own. */
  submixOf(kind: "radio" | "phone"): number {
    const override = this.overrides[kind];
    if (override !== null) return override;
    const on =
      kind === "radio"
        ? state.settings.radioSubmix
        : state.settings.phoneSubmix;
    if (!on || this.taken(kind)) return -1;
    const def = DEFAULTS[kind];
    return submixes.create(def.name, def.spec, GetCurrentResourceName());
  }

  /** A running script brings its own effect for the kind (and none was handed over with `setOverride`). */
  private taken(kind: "radio" | "phone"): boolean {
    return (
      this.overrides[kind] === null &&
      (takeoverKey.get()?.[kind].length ?? 0) > 0
    );
  }

  /** A talker's radio / phone / loudspeaker voice on or off. */
  toggle(serverId: number, on: boolean, kind: EffectKind): void {
    if (!this.enabled || state.mutedLocally.has(serverId)) return;
    if (on) {
      this.active.set(serverId, kind);
      return this.apply(serverId, kind);
    }
    // Someone still in our call (or heard through a loudspeaker) keeps the phone voice.
    if (kind === "radio" && state.call.has(serverId))
      return this.toggle(serverId, true, "phone");
    this.active.delete(serverId);
    MumbleSetVolumeOverrideByServerId(serverId, -1);
    // a kind a script took over keeps that script's filter
    if (!this.filtered.has(serverId)) return;
    setTimeout(() => {
      if (!this.active.has(serverId) && this.filtered.delete(serverId))
        this.restore(serverId);
    }, 250);
  }

  /** Silences one player for this client only. */
  toggleMute(serverId: number): void {
    if (state.mutedLocally.delete(serverId)) {
      if (this.enabled) MumbleSetVolumeOverrideByServerId(serverId, -1);
      return;
    }
    state.mutedLocally.add(serverId);
    if (this.enabled) MumbleSetVolumeOverrideByServerId(serverId, 0);
  }

  /** Applies the voices that are on again (all, or one talker's). */
  private refresh(only?: number): void {
    if (!this.enabled) return;
    for (const [id, kind] of this.active)
      if ((only === undefined || id === only) && !state.mutedLocally.has(id))
        this.apply(id, kind);
  }

  /**
   * Volume and filter of a talker by kind and signal: quieter below full bars, broken at 1, silent at 0. A kind a
   * script took over keeps that script's filter (it gets the bars with the talk event).
   */
  private apply(serverId: number, kind: EffectKind): void {
    const filter = kind === "radio" ? "radio" : "phone";
    // a loudspeaker voice comes with the bars of its phones, not this listener's
    const bars =
      kind === "speaker"
        ? signal.peer(serverId, "phone")
        : signal.quality(serverId, kind);
    const scale =
      bars >= FULL_BARS
        ? 1
        : bars === 0
          ? 0
          : (state.settings.signalVolumes[bars - 1] ?? 1);
    MumbleSetVolumeOverrideByServerId(serverId, this.volume(kind) * scale);
    const weak =
      bars === 1 && state.settings.signalWeakEffect && !this.taken(filter);
    const submix = weak
      ? submixes.create(
          DEFAULTS.weak.name,
          DEFAULTS.weak.spec,
          GetCurrentResourceName(),
        )
      : this.submixOf(filter);
    if (submix >= 0) {
      MumbleSetSubmixForServerId(serverId, submix);
      this.filtered.add(serverId);
    } else if (this.filtered.delete(serverId)) this.restore(serverId);
  }

  private volume(kind: EffectKind): number {
    return kind === "speaker"
      ? state.settings.speakerVolume / 100
      : state.volume(kind);
  }

  /** Back to the talker's lasting effect, or none. */
  private restore(serverId: number): void {
    const name = submixBag.get(serverId);
    MumbleSetSubmixForServerId(serverId, name ? submixes.get(name) : -1);
  }
}

export const effects = new Effects();

/** The radio click: GTA's own squelch sounds, so no NUI is needed. */
export function micClick(on: boolean): void {
  if (!state.micClicks()) return;
  PlaySoundFrontend(
    -1,
    on ? "Start_Squelch" : "End_Squelch",
    "CB_RADIO_SFX",
    true,
  );
}
