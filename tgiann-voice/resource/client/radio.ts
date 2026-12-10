import { cache, Keybind, notify, onServerEvent, TickLoop } from "lib/client";
import { EVENTS, Locale, PMA, RADIO_CHANGES } from "common";
import { radioAnim } from "./anim";
import { effects, micClick } from "./effects";
import { isChannelId, isServerId, parseMembers } from "./members";
import { removes } from "./removes";
import { retarget } from "./retarget";
import { signal } from "./signal";
import { deadBag, pmaDeadBag, state } from "./state";

/** INPUT_PUSH_TO_TALK: held by script while the radio key is down, so the game transmits in push-to-talk mode too. */
const PUSH_TO_TALK = 249;

/** The radio: membership of every joined frequency from the server, push-to-talk on the active one, clicks, animation. */
class Radio {
  /** Joins (true) and leaves (false) not sent yet, the last ask per frequency wins; sent as one request. */
  private readonly changes = new Map<number, boolean>();
  /** The frequency to talk on once the changes are applied (0 keeps the current one). */
  private changeActive = 0;
  private sendQueued = false;
  private nextSend = 0;

  private readonly holdTalk = new TickLoop(() => {
    SetControlNormal(0, PUSH_TO_TALK, 1);
    SetControlNormal(1, PUSH_TO_TALK, 1);
    SetControlNormal(2, PUSH_TO_TALK, 1);
  });

  start(): void {
    new Keybind({
      name: "voice_radio",
      description: Locale("KEYBIND_RADIO"),
      defaultKey: GetConvar("voice_defaultRadio", "LMENU"),
      onPressed: () => this.press(),
      onReleased: () => this.release(),
    });
    // Signal lost while talking: the server already stopped relaying.
    signal.onOwn((kind, bars) => {
      if (kind === "radio" && bars === 0) this.release();
    });
    onServerEvent(
      PMA.syncRadioData,
      {
        args: ([members, , channel]) =>
          isChannelId(channel) ? [parseMembers(members), channel] : null,
      },
      (members, channel) => this.sync(channel, members),
    );
    onServerEvent(
      PMA.addPlayerToRadio,
      {
        args: ([id, , channel]) =>
          isServerId(id) && isChannelId(channel) ? [id, channel] : null,
      },
      (id, channel) => {
        this.members(channel).set(id, false);
        if (state.radioPressed && channel === state.radioChannel) retarget();
      },
    );
    onServerEvent(
      PMA.removePlayerFromRadio,
      {
        args: ([id, channel]) =>
          isServerId(id) ? [id, isChannelId(channel) ? channel : 0] : null,
      },
      (id, channel) => this.removeMember(id, channel),
    );
    onServerEvent(
      PMA.setTalkingOnRadio,
      {
        args: ([id, talking, channel, bars]) =>
          isServerId(id) && typeof talking === "boolean"
            ? [
                id,
                talking,
                isChannelId(channel) ? channel : 0,
                typeof bars === "number" ? bars : null,
              ]
            : null,
      },
      (id, talking, channel, bars) => {
        if (id === cache.serverId) return;
        this.radios(channel)?.set(id, talking);
        if (talking && bars !== null) signal.setPeer(id, "radio", bars);
        effects.toggle(id, talking, "radio");
        micClick(talking);
      },
    );
    onServerEvent(
      PMA.clSetPlayerRadio,
      { args: ([channel]) => (isChannelId(channel) ? [channel] : null) },
      (channel) => {
        if (channel !== state.radioChannel && state.radioPressed)
          this.release();
        state.radioChannel = channel;
      },
    );
  }

  /** The active frequency; 0 leaves every frequency. The server answers with the result. */
  setChannel(channel: number): void {
    if (!state.settings.radio) return;
    this.flush();
    emitNet(PMA.setPlayerRadio, channel);
  }

  /**
   * Hear one more frequency (the settings limit how many) and with `active` talk on it, or leave one. Asks made in the
   * same tick go to the server as one request, at most one per `RADIO_CHANGES.everyMs`, so a burst is never dropped.
   */
  listen(channel: number, on: boolean, active = false): void {
    if (!state.settings.radio || channel === 0) return;
    this.changes.delete(channel);
    this.changes.set(channel, on);
    if (on && active) this.changeActive = channel;
    else if (!on && this.changeActive === channel) this.changeActive = 0;
    if (this.sendQueued) return;
    this.sendQueued = true;
    setTimeout(
      () => this.sendChanges(),
      Math.max(0, this.nextSend - GetGameTimer()),
    );
  }

  /** Drops a join of this frequency that is not sent yet. */
  cancel(channel: number): void {
    if (this.changes.get(channel) !== true) return;
    this.changes.delete(channel);
    if (this.changeActive === channel) this.changeActive = 0;
  }

  /**
   * Sends every ask still waiting (removes and this batch) right now: a request that goes out at once calls this first,
   * so the server gets everything in the order it was asked.
   */
  flush(): void {
    removes.flush();
    while (this.changes.size > 0 || this.changeActive !== 0) this.sendBatch();
  }

  private sendChanges(): void {
    this.sendQueued = false;
    this.sendBatch();
    if (this.changes.size > 0) {
      this.sendQueued = true;
      setTimeout(() => this.sendChanges(), RADIO_CHANGES.everyMs);
    }
  }

  private sendBatch(): void {
    const changes: [number, boolean][] = [];
    for (const [channel, on] of this.changes) {
      if (changes.length === RADIO_CHANGES.max) break;
      this.changes.delete(channel);
      // sent even when it looks done here: an earlier change of it may still be on the way (the server skips no-ops)
      changes.push([channel, on]);
    }
    const active = this.changes.size > 0 ? 0 : this.changeActive;
    if (this.changes.size === 0) this.changeActive = 0;
    if (changes.length > 0 || (active !== 0 && active !== state.radioChannel)) {
      this.nextSend = GetGameTimer() + RADIO_CHANGES.everyMs;
      removes.flush();
      emitNet(EVENTS.radioChanges, changes, active);
    }
  }

  /** Talk on another joined frequency (or one whose join is still waiting, sent first). */
  setActive(channel: number): void {
    if (!state.radios.has(channel) && this.changes.get(channel) !== true)
      return;
    this.flush();
    emitNet(EVENTS.radioActive, channel);
  }

  private radios(channel: number): Map<number, boolean> | undefined {
    return state.radios.get(channel);
  }

  private members(channel: number): Map<number, boolean> {
    let members = state.radios.get(channel);
    if (!members) state.radios.set(channel, (members = new Map()));
    return members;
  }

  private sync(channel: number, members: Map<number, boolean> | null): void {
    const list = this.members(channel);
    list.clear();
    for (const [id, talking] of members ?? []) {
      list.set(id, talking);
      if (id !== cache.serverId && talking) effects.toggle(id, true, "radio");
    }
  }

  private removeMember(id: number, channel: number): void {
    if (id !== cache.serverId) {
      this.radios(channel)?.delete(id);
      if (!state.onAnyRadio(id)) effects.toggle(id, false, "radio");
    } else if (channel !== 0) {
      // This player left the frequency (0: a refused join, nothing was joined).
      const members = this.radios(channel);
      state.radios.delete(channel);
      for (const member of members?.keys() ?? [])
        if (member !== id && !state.onAnyRadio(member))
          effects.toggle(member, false, "radio");
      if (channel === state.radioChannel && state.radioPressed) this.release();
    }
    if (state.radioPressed) retarget();
  }

  private canTalk(): boolean {
    return (
      state.settings.radio &&
      state.radioEnabled &&
      state.radioDisableBits === 0 &&
      state.radioChannel > 0 &&
      deadBag.get(cache.serverId) !== true &&
      pmaDeadBag.get(cache.serverId) !== true &&
      !IsEntityDead(cache.ped)
    );
  }

  private press(): void {
    if (state.radioPressed || !this.canTalk()) return;
    if (signal.own.radio === 0)
      return notify(Locale("NOTIFY_NO_SIGNAL"), "error");
    state.radioPressed = true;
    retarget();
    emitNet(PMA.setTalkingOnRadio, true);
    micClick(true);
    this.holdTalk.set(true);
    emit(PMA.radioActive, true);
    radioAnim.play(state.radioChannel);
  }

  private release(): void {
    if (!state.radioPressed) return;
    state.radioPressed = false;
    this.holdTalk.set(false);
    retarget();
    emit(PMA.radioActive, false);
    micClick(false);
    radioAnim.stop();
    emitNet(PMA.setTalkingOnRadio, false);
  }
}

export const radio = new Radio();

radio.start();
