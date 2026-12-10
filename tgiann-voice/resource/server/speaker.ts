import { every, playerPositions, PlayerMap, playersNear } from "lib/server";
import { EVENTS } from "common";
import { FULL_BARS } from "common/signal";
import { barsOf, cutOff } from "./bars";
import { content } from "./content";
import type { Groups } from "./groups/groups";
import { speakerBag, type Players, type VoicePlayer } from "./players";
import type { Router } from "./routing/router";

/**
 * What one client's loudspeaker audio is: whom to reach, whom to hear as a call or as a loudspeaker, and the phone
 * bars below full that voice comes with (the lower of the speaker phone's and the far side's).
 */
interface Audio {
  send: number[];
  call: number[];
  speaker: number[];
  bars: Record<number, number>;
}
const key = (a: Audio): string =>
  `${a.send.join(",")}|${a.call.join(",")}|${a.speaker.join(",")}|${JSON.stringify(a.bars)}`;
const EMPTY: Audio = { send: [], call: [], speaker: [], bars: {} };
const EMPTY_KEY = key(EMPTY);

/** A phone with the loudspeaker on: its call and the players standing around it. */
interface Holder {
  call: number;
  near: Set<number>;
}

/**
 * Phone loudspeakers: players near a phone with the speaker on hear the other side of the call (and, two-way, are
 * heard by it). A 1 s job runs only while a speaker is on. Enhanced puts the bystanders into the call's channel;
 * Mumble clients get their extra send / hear sets (`EVENTS.callAudio`), only when a set changed.
 */
export class Speakers {
  private readonly holders = new Map<number, Holder>();
  /** Per client: the audio last sent (Mumble). */
  private readonly sent = new PlayerMap<string>();
  /** A holder's or call member's phone bars changed in the running signal pass. */
  private dirty = false;
  private readonly timer = every(1000, () => this.update(), {
    active: false,
    name: "speakers",
  });

  constructor(
    private readonly players: Players,
    private readonly groups: Groups,
    private readonly router: Router,
  ) {
    // A new call or a hang-up turns the loudspeaker off.
    groups.onCallChange((source) => {
      if (this.holders.has(source)) this.set(source, false);
    });
  }

  isOn(source: number): boolean {
    return this.holders.has(source);
  }

  /** Loudspeaker on / off for a player in a call. */
  set(source: number, on: boolean): boolean {
    const player = this.players.get(source);
    return player ? this.apply(player, on) : false;
  }

  /** A player's phone bars changed: the loudspeakers they hold or talk through are placed again at `flush`. */
  signalChanged(source: number): void {
    if (this.dirty) return;
    for (const [holder, { call }] of this.holders)
      if (holder === source || this.groups.callMembers(call).has(source)) {
        this.dirty = true;
        return;
      }
  }

  /** After a signal pass: one placement for every bars change in it. */
  flush(): void {
    if (!this.dirty) return;
    this.dirty = false;
    this.update();
  }

  /** The player left (already gone from `players`): their speaker goes off, they stop being a bystander. */
  drop(player: VoicePlayer): void {
    const source = player.source;
    if (this.holders.has(source)) this.apply(player, false);
    for (const holder of this.holders.values()) holder.near.delete(source);
  }

  private apply(player: VoicePlayer, on: boolean): boolean {
    const source = player.source;
    if (on && (!content.settings.speaker || player.call === 0)) return false;
    if (on === this.holders.has(source)) return true;
    player.speaker = on;
    speakerBag.set(source, on);
    if (on) this.holders.set(source, { call: player.call, near: new Set() });
    else {
      this.place(source, new Set());
      this.holders.delete(source);
    }
    this.update();
    this.timer.set(this.holders.size > 0);
    return true;
  }

  private update(): void {
    const radius = content.settings.speakerRadius;
    // every position read once for all holders
    const positions = this.holders.size > 0 ? playerPositions() : new Map();
    for (const [source, holder] of this.holders) {
      // a speaker phone without signal carries nothing
      if (cutOff(source, "phone")) {
        this.place(source, new Set());
        continue;
      }
      const members = this.groups.callMembers(holder.call);
      const near = new Set(
        playersNear(positions, source, radius).filter(
          (id) => id !== source && !members.has(id),
        ),
      );
      this.place(source, near);
    }
    if (this.router.backend === "mumble") this.sendAudio();
  }

  /** Enhanced: bystanders join / leave the call's channel. */
  private place(source: number, next: Set<number>): void {
    const holder = this.holders.get(source);
    if (!holder) return;
    const talks = content.settings.speakerBidirectional;
    for (const id of holder.near)
      if (!next.has(id))
        this.router.callBystander(id, holder.call, false, talks);
    for (const id of next)
      if (!holder.near.has(id))
        this.router.callBystander(id, holder.call, true, talks);
    holder.near = next;
  }

  /** Mumble: every affected client's send / hear sets, sent when they changed. */
  private sendAudio(): void {
    const audio = new Map<number, Audio>();
    const of = (id: number): Audio => {
      let a = audio.get(id);
      if (!a)
        audio.set(id, (a = { send: [], call: [], speaker: [], bars: {} }));
      return a;
    };
    const lower = (a: Audio, id: number, bars: number) => {
      if (bars < (a.bars[id] ?? FULL_BARS)) a.bars[id] = bars;
    };
    const twoWay = content.settings.speakerBidirectional;
    for (const [source, holder] of this.holders) {
      const held = barsOf(source, "phone");
      // a far side without signal is out of the call already
      const remote = [...this.groups.callMembers(holder.call).keys()].filter(
        (id) => id !== source && !cutOff(id, "phone"),
      );
      for (const b of holder.near) {
        const mine = of(b);
        mine.speaker.push(...remote);
        if (twoWay) mine.send.push(...remote);
        for (const r of remote) {
          lower(mine, r, Math.min(held, barsOf(r, "phone")));
          of(r).send.push(b);
          if (twoWay) {
            of(r).call.push(b);
            lower(of(r), b, held);
          }
        }
      }
    }
    for (const [id, last] of this.sent)
      if (!audio.has(id) && last !== EMPTY_KEY) {
        emitNet(EVENTS.callAudio, id, EMPTY);
        this.sent.set(id, EMPTY_KEY);
      }
    for (const [id, a] of audio) {
      const k = key(a);
      if (this.sent.get(id) === k) continue;
      this.sent.set(id, k);
      emitNet(EVENTS.callAudio, id, a);
    }
  }
}
