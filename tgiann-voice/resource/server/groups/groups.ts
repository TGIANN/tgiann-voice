import { bridge, PlayerMap } from "lib/server";
import { EVENTS, Locale, PMA } from "common";
import { FULL_BARS, type SignalKind } from "common/signal";
import { barsOf, cutOff } from "../bars";
import { checks } from "../checks";
import { content } from "../content";
import { callBag, radioBag, type Players, type VoicePlayer } from "../players";
import type { Router } from "../routing/router";
import { CallMembers } from "./calls";
import { describeMembers, table, type Members } from "./members";

/**
 * Radio frequencies and phone calls: who is on which, with the pma-voice compatible events so radio and phone UIs
 * keep working. A player hears every frequency they joined and talks on the active one. Snapshot (`syncRadioData` / `syncCallData`) to the one joining, deltas only to that channel's members;
 * radio events carry the frequency as an extra last argument.
 */
export class Groups {
  private readonly radios = new Map<number, Members>();
  private readonly calls: CallMembers;
  private readonly callListeners: Array<(source: number, old: number) => void> =
    [];
  private readonly radioLeftListeners: Array<(source: number) => void> = [];
  /**
   * Frequencies a player may not be on yet but has not lost: the active one kept over a restart of tgiann-voice, or the
   * ones left while no bridge knew who they are (their framework stopped, they left their character). Given back by
   * `restoreHeld` once they may join. Forgotten when a bridge knows the player and the access rules refuse them, when
   * the player changes their radio themselves (a join or leave that happened, radio off), or on a drop.
   */
  private readonly held = new PlayerMap<{
    channels: number[];
    active: number;
  }>();

  constructor(
    private readonly players: Players,
    private readonly router: Router,
  ) {
    this.calls = new CallMembers(router);
  }

  /** The active frequency (replaces the old active one); 0 leaves every frequency. */
  setRadio(source: number, channel: number): void {
    const player = this.players.get(source);
    if (!player || !content.settings.radio) return;
    if (channel === 0) {
      this.held.delete(source);
      if (player.radios.size === 0 && player.radio === 0) return;
      for (const ch of player.radios) this.leaveRadio(player, ch);
      return this.activate(player, 0);
    }
    if (player.radios.has(channel)) {
      if (player.radio !== channel) this.dropHeldActive(source);
      return this.activate(player, channel);
    }
    if (!checks.canJoinRadio(source, channel)) return this.refuse(player);
    this.held.delete(source);
    if (player.radio !== 0) this.leaveRadio(player, player.radio);
    this.joinRadio(player, channel);
    this.activate(player, channel);
  }

  /** A player's own join refused before it reached `setRadio` (the radio item rule): told as any refused join. */
  refuseRadio(source: number): void {
    const player = this.players.get(source);
    if (player) this.refuse(player);
  }

  /** Hear one more frequency without talking on it (up to the settings' limit), or leave one. */
  listen(source: number, channel: number, on: boolean): boolean {
    const had = this.players.get(source)?.radios.has(channel) ?? false;
    const done = this.setListening(source, channel, on);
    // Only a change the player made forgets what is held; a request for what they already have changes nothing.
    if (done && had !== on) this.held.delete(source);
    else if (!on) this.unhold(source, channel);
    return done;
  }

  /** Drops one held frequency (the player turned it off while it was held). */
  private unhold(source: number, channel: number): void {
    const held = this.held.get(source);
    if (!held) return;
    const channels = held.channels.filter((ch) => ch !== channel);
    if (channels.length === 0) this.held.delete(source);
    else
      this.held.set(source, {
        channels,
        active: held.active === channel ? 0 : held.active,
      });
  }

  private setListening(source: number, channel: number, on: boolean): boolean {
    const player = this.players.get(source);
    if (!player || !content.settings.radio || channel === 0) return false;
    if (!on) {
      if (!player.radios.has(channel)) return false;
      this.leaveRadio(player, channel);
      if (player.radio === channel)
        this.activate(player, player.radios.values().next().value ?? 0);
      return true;
    }
    if (player.radios.has(channel)) return true;
    if (player.radios.size >= content.settings.maxRadioChannels) return false;
    if (!checks.canJoinRadio(source, channel)) return false;
    this.joinRadio(player, channel);
    if (player.radio === 0) this.activate(player, channel);
    return true;
  }

  /** Talk on another frequency the player already hears. */
  setActive(source: number, channel: number): boolean {
    const player = this.players.get(source);
    if (!player?.radios.has(channel)) return false;
    if (player.radio !== channel) this.dropHeldActive(source);
    this.activate(player, channel);
    return true;
  }

  /** The player picked their talk frequency themselves: a later restore does not take it back. */
  private dropHeldActive(source: number): void {
    const held = this.held.get(source);
    if (held) this.held.set(source, { ...held, active: 0 });
  }

  setRadioTalking(source: number, talking: boolean): void {
    const player = this.players.get(source);
    if (player) this.talk(player, talking);
  }

  /**
   * Talking on the active frequency (the player may already have left `players` while dropping); not without radio
   * signal. Members get the talker's bars as one more argument, for their side of the weak signal effect.
   */
  private talk(player: VoicePlayer, talking: boolean): void {
    const { source, radio: channel } = player;
    const members = this.radios.get(channel);
    if (!members?.has(source) || members.get(source) === talking) return;
    if (talking && cutOff(source, "radio")) return;
    members.set(source, talking);
    const bars = barsOf(source, "radio");
    for (const member of members.keys())
      if (member !== source)
        emitNet(PMA.setTalkingOnRadio, member, source, talking, channel, bars);
    this.router.radioTalk(source, channel, talking);
  }

  /**
   * A player's bars changed (`signal.ts`). The radio: a talker who lost signal stops, the active frequency's members
   * get a talker's new bars. A call: its members get them. Losing or regaining all signal takes the player out of, or
   * back into, the routing of their frequencies or call (on Enhanced the server carries that audio; on Mumble the
   * clients silence it from the bars).
   */
  signalChanged(
    source: number,
    kind: SignalKind,
    bars: number,
    old: number,
  ): void {
    const player = this.players.get(source);
    if (!player) return;
    const cut = bars === 0;
    const flipped = cut !== (old === 0);
    if (kind === "radio") {
      const members = this.radios.get(player.radio);
      if (cut) this.talk(player, false);
      else if (members?.get(source) === true)
        for (const member of members.keys())
          if (member !== source)
            emitNet(EVENTS.peerSignal, member, source, kind, bars);
      if (flipped)
        for (const channel of player.radios)
          if (cut) this.router.radioLeave(source, channel);
          else this.router.radioJoin(source, channel);
      return;
    }
    if (player.call === 0) return;
    for (const member of this.calls.members(player.call).keys())
      if (member !== source)
        emitNet(EVENTS.peerSignal, member, source, kind, bars);
    if (flipped)
      if (cut) this.router.callLeave(source, player.call);
      else this.router.callJoin(source, player.call);
  }

  /** The bars below full of everyone a player hears now (talkers on their frequencies, call members). */
  sendPeerBars(source: number): void {
    const player = this.players.get(source);
    if (!player) return;
    for (const channel of player.radios) this.sendTalkerBars(source, channel);
    if (player.call === 0) return;
    for (const member of this.calls.members(player.call).keys()) {
      const bars = barsOf(member, "phone");
      if (member !== source && bars < FULL_BARS)
        emitNet(EVENTS.peerSignal, source, member, "phone", bars);
    }
  }

  /** The bars below full of the players talking on a frequency, to one listener. */
  private sendTalkerBars(source: number, channel: number): void {
    for (const [member, talking] of this.radios.get(channel) ?? []) {
      const bars = barsOf(member, "radio");
      if (talking && member !== source && bars < FULL_BARS)
        emitNet(EVENTS.peerSignal, source, member, "radio", bars);
    }
  }

  /** Puts the player in a call (0 hangs up) and tells their client, which keeps no call of its own until then. */
  setCall(source: number, channel: number): void {
    const player = this.players.get(source);
    if (!player || !content.settings.phone) return;
    emitNet(PMA.clSetPlayerCall, source, channel);
    if (player.call === channel) return;
    const old = player.call;
    if (old !== 0) this.calls.leave(source, old);
    player.call = channel;
    if (channel !== 0) this.calls.join(source, channel);
    callBag.set(source, channel);
    for (const listener of this.callListeners) listener(source, old);
  }

  /** A call request the server refused: the client is told the call it is still in. */
  refuseCall(source: number): void {
    emitNet(PMA.clSetPlayerCall, source, this.players.get(source)?.call ?? 0);
  }

  onCallChange(listener: (source: number, old: number) => void): void {
    this.callListeners.push(listener);
  }

  /** `listener(source)` once a player is on no frequency any more. */
  onRadioLeft(listener: (source: number) => void): void {
    this.radioLeftListeners.push(listener);
  }

  /** Members of a call (empty when none). */
  callMembers(channel: number): ReadonlyMap<number, boolean> {
    return this.calls.members(channel);
  }

  /** A frequency's members: `{ [source]: talking }`. */
  radioMembers(channel: number): Record<string, boolean> {
    const members = this.radios.get(channel);
    return members ? table(members) : {};
  }

  /**
   * Jobs, duty or spans changed: leave the frequencies the access rules no longer allow. A player a bridge knows is
   * told; one nobody reported is not refused, only unknown, so what they left is held for `restoreHeld`.
   */
  recheck(source: number): void {
    const player = this.players.get(source);
    if (!player) return;
    const active = player.radio;
    const left: number[] = [];
    for (const channel of Array.from(player.radios))
      if (
        !checks.jobAllows(source, channel) &&
        this.setListening(source, channel, false)
      )
        left.push(channel);
    if (left.length === 0) return;
    if (bridge.loaded(source))
      return bridge.notify(source, Locale("NOTIFY_RADIO_REVOKED"), "error");
    this.hold(source, left, left.includes(active) ? active : 0);
  }

  /** Keeps frequencies for `restoreHeld` (added to what is held already); `active` is the one to talk on again. */
  hold(source: number, channels: number[], active: number): void {
    const held = this.held.get(source);
    const all = new Set([...(held?.channels ?? []), ...channels]);
    this.held.set(source, {
      channels: [...all],
      active: active !== 0 ? active : (held?.active ?? 0),
    });
  }

  /**
   * Keeps only the held frequencies the player's jobs and gangs pass, on duty or not: they wait for duty or the radio
   * item, which change on the same character. The rest were refused, not unknown.
   */
  keepMemberHeld(source: number): void {
    const held = this.held.get(source);
    if (!held) return;
    const kept = held.channels.filter((ch) => checks.memberAllows(source, ch));
    if (kept.length === 0) this.held.delete(source);
    else
      this.held.set(source, {
        channels: kept,
        active: kept.includes(held.active) ? held.active : 0,
      });
  }

  /** Players with held frequencies. */
  holders(): number[] {
    return Array.from(this.held.keys());
  }

  /** The held frequencies the player may join now (access rules and scripts' checks; the caller checks items). */
  joinableHeld(source: number): number[] {
    const held = this.held.get(source);
    if (!held || !content.settings.radio) return [];
    return held.channels.filter((channel) =>
      checks.canJoinRadio(source, channel),
    );
  }

  /** Gives back held frequencies (from `joinableHeld`); answers the ones joined. What is still refused stays held. */
  restoreHeld(source: number, channels: number[]): number[] {
    const held = this.held.get(source);
    const player = this.players.get(source);
    if (!held || !player) return [];
    const joined = channels.filter(
      (channel) =>
        player.radios.has(channel) || this.setListening(source, channel, true),
    );
    if (joined.includes(held.active)) this.activate(player, held.active);
    const rest = held.channels.filter((channel) => !joined.includes(channel));
    if (rest.length === 0) this.held.delete(source);
    else
      this.held.set(source, {
        channels: rest,
        active: joined.includes(held.active) ? 0 : held.active,
      });
    return joined;
  }

  /** The player left: tell the members of their frequencies and call. */
  drop(player: VoicePlayer): void {
    for (const channel of player.radios) this.leaveRadio(player, channel);
    if (player.call !== 0) this.calls.leave(player.source, player.call);
  }

  describe(): string[] {
    return [...describeMembers("radio", this.radios), ...this.calls.describe()];
  }

  /** The frequency push-to-talk sends on; the client is always told (it never guesses). */
  private activate(player: VoicePlayer, channel: number): void {
    if (player.radio !== channel) {
      this.talk(player, false);
      player.radio = channel;
    }
    emitNet(PMA.clSetPlayerRadio, player.source, channel);
    radioBag.set(player.source, channel);
  }

  private refuse(player: VoicePlayer): void {
    emitNet(PMA.removePlayerFromRadio, player.source, player.source, 0);
    bridge.notify(player.source, Locale("NOTIFY_RADIO_DENIED"), "error");
    radioBag.set(player.source, player.radio);
  }

  private joinRadio(player: VoicePlayer, channel: number): void {
    let members = this.radios.get(channel);
    if (!members) this.radios.set(channel, (members = new Map()));
    const source = player.source;
    const name = content.settings.syncNames ? checks.radioName(source) : false;
    for (const member of members.keys())
      emitNet(PMA.addPlayerToRadio, member, source, name, channel);
    members.set(source, false);
    player.radios.add(channel);
    emitNet(PMA.syncRadioData, source, table(members), name, channel);
    this.sendTalkerBars(source, channel);
    if (!cutOff(source, "radio")) this.router.radioJoin(source, channel);
  }

  private leaveRadio(player: VoicePlayer, channel: number): void {
    const members = this.radios.get(channel);
    player.radios.delete(channel);
    if (player.radios.size === 0)
      for (const listener of this.radioLeftListeners) listener(player.source);
    if (!members) return;
    if (player.radio === channel) this.talk(player, false);
    for (const member of members.keys())
      emitNet(PMA.removePlayerFromRadio, member, player.source, channel);
    members.delete(player.source);
    if (members.size === 0) this.radios.delete(channel);
    if (!cutOff(player.source, "radio"))
      this.router.radioLeave(player.source, channel);
  }
}
