import { cache, Keybind } from "lib/client";
import { EVENTS, Locale, PMA, RANGE_EVERY_MS } from "common";
import { mumble } from "./mumble";
import { backendKey, proximityBag, state } from "./state";

/** The range the player picked: cycled with a key, set by scripts, applied by the server (the `proximity` bag). */
class Proximity {
  /** The cycle was blocked by `overrideProximityRange(range, true)`; clearing the override unblocks it. */
  private blockedByOverride = false;
  private lastIndex = 0;
  /** The script range asked last and not sent yet (null gives the own range back); undefined when none waits. */
  private range: number | null | undefined;
  private sendQueued = false;
  private nextSend = 0;

  start(): void {
    new Keybind({
      name: "voice_cycle",
      description: Locale("KEYBIND_CYCLE"),
      defaultKey: GetConvar("voice_defaultCycle", "F11"),
      onPressed: () => this.cycle(),
    });
    proximityBag.onChange((id, value) => {
      if (id !== cache.serverId || !value) return;
      if (backendKey.get() === "mumble") mumble.applyRange();
      if (value.index === this.lastIndex) return;
      this.lastIndex = value.index;
      emit(PMA.setTalkingMode, value.index);
    });
    this.lastIndex = proximityBag.get(cache.serverId)?.index ?? 0;
  }

  /** The next range of the settings' list, back to the first after the last. */
  cycle(): void {
    if (!state.settings.cycle || state.cycleBlocked) return;
    const current = proximityBag.get(cache.serverId)?.index ?? 0;
    const next = current >= state.settings.modes.length ? 1 : current + 1;
    this.pick(next);
  }

  /** Asks for a range of the settings' list; a script range still waiting goes first, so the server gets them in order. */
  pick(index: number): void {
    this.sendRange();
    emitNet(EVENTS.setMode, index);
  }

  /** A script sets the range (and may stop the player cycling it). */
  override(range: unknown, disableCycle: unknown): void {
    if (typeof range !== "number") throw new Error("'range' expected a number");
    this.askRange(range);
    if (disableCycle === true) {
      state.cycleBlocked = true;
      this.blockedByOverride = true;
    }
  }

  /** Gives the player's own range back. */
  clear(): void {
    this.askRange(null);
    if (!this.blockedByOverride) return;
    this.blockedByOverride = false;
    state.cycleBlocked = false;
  }

  /** Sends the last range asked, at most once per `RANGE_EVERY_MS`: the server drops faster requests, a clear too. */
  private askRange(range: number | null): void {
    this.range = range;
    if (this.sendQueued) return;
    this.sendQueued = true;
    setTimeout(
      () => {
        this.sendQueued = false;
        this.sendRange();
      },
      Math.max(0, this.nextSend - GetGameTimer()),
    );
  }

  private sendRange(): void {
    if (this.range === undefined) return;
    this.nextSend = GetGameTimer() + RANGE_EVERY_MS;
    emitNet(EVENTS.setRange, this.range);
    this.range = undefined;
  }
}

export const proximity = new Proximity();

proximity.start();
