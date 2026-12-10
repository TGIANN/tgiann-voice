import { cache, onServerEvent } from "lib/client";
import { isRecord } from "lib/shared";
import { EVENTS, PMA } from "common";
import { effects } from "./effects";
import { FULL_BARS } from "common/signal";
import { isChannelId, isServerId, parseMembers } from "./members";
import { mumble } from "./mumble";
import { removes } from "./removes";
import { signal } from "./signal";
import { backendKey, speakerBag, state, type SpeakerAudio } from "./state";

const ids = (v: unknown): number[] =>
  Array.isArray(v) ? v.filter((id): id is number => isServerId(id)) : [];

const barsMap = (v: unknown): Map<number, number> => {
  const out = new Map<number, number>();
  if (!isRecord(v)) return out;
  for (const [id, bars] of Object.entries(v)) {
    const source = Number(id);
    if (
      isServerId(source) &&
      typeof bars === "number" &&
      bars >= 0 &&
      bars < FULL_BARS
    )
      out.set(source, Math.floor(bars));
  }
  return out;
};

const toAudio = (v: unknown): SpeakerAudio | null =>
  isRecord(v)
    ? {
        send: ids(v.send),
        call: ids(v.call),
        speaker: ids(v.speaker),
        bars: barsMap(v.bars),
      }
    : null;

/** Phone calls: everyone in the call hears everyone; a loudspeaker lets players nearby join in. */
class Phone {
  start(): void {
    onServerEvent(
      PMA.syncCallData,
      { args: ([members]) => [parseMembers(members)] },
      (members) => {
        state.call.clear();
        for (const id of members?.keys() ?? []) this.add(id);
        this.retarget();
      },
    );
    onServerEvent(
      PMA.addPlayerToCall,
      { args: ([id]) => (isServerId(id) ? [id] : null) },
      (id) => {
        this.add(id);
        this.retarget();
      },
    );
    onServerEvent(
      PMA.removePlayerFromCall,
      { args: ([id]) => (isServerId(id) ? [id] : null) },
      (id) => this.remove(id),
    );
    onServerEvent(
      PMA.clSetPlayerCall,
      { args: ([channel]) => (isChannelId(channel) ? [channel] : null) },
      (channel) => (state.callChannel = channel),
    );
    onServerEvent(
      EVENTS.callAudio,
      { args: ([audio]) => [toAudio(audio)] },
      (audio) => this.setSpeakerAudio(audio),
    );
  }

  /** Asks to join a call (0 hangs up); the server answers with the call the player is in. */
  setChannel(channel: number): void {
    if (!state.settings.phone) return;
    removes.drop(channel);
    removes.flush();
    emitNet(PMA.setPlayerCall, channel);
  }

  /** The loudspeaker of this player's phone (only during a call). */
  setSpeaker(on: boolean): void {
    emitNet(EVENTS.setSpeaker, on);
  }

  speaker(): boolean {
    return speakerBag.get(cache.serverId) === true;
  }

  private add(id: number): void {
    state.call.set(id, false);
    if (id !== cache.serverId) effects.toggle(id, true, "phone");
  }

  private remove(id: number): void {
    if (id === cache.serverId) {
      // only the members: the call this player is in comes from its own request or the server (a switch leaves one)
      const others = [...state.call.keys()].filter((m) => m !== id);
      state.call.clear();
      for (const member of others) {
        effects.toggle(member, false, "phone");
        signal.forget(member, "phone");
      }
    } else {
      state.call.delete(id);
      effects.toggle(id, false, "phone");
      signal.forget(id, "phone");
    }
    this.retarget();
  }

  /** What a loudspeaker adds: players heard as a call, players heard through a speaker, players to reach. */
  private setSpeakerAudio(next: SpeakerAudio | null): void {
    const audio = next ?? { send: [], call: [], speaker: [], bars: new Map() };
    const old = state.speakerAudio;
    const heard = new Set([...audio.call, ...audio.speaker]);
    for (const id of [...old.call, ...old.speaker])
      if (!heard.has(id) && !state.call.has(id)) {
        signal.forget(id, "phone");
        effects.toggle(id, false, "phone");
      }
    for (const id of heard)
      signal.setPeer(id, "phone", audio.bars.get(id) ?? FULL_BARS);
    for (const id of audio.call) effects.toggle(id, true, "phone");
    for (const id of audio.speaker) effects.toggle(id, true, "speaker");
    state.speakerAudio = audio;
    this.retarget();
  }

  private retarget(): void {
    if (backendKey.get() === "mumble") mumble.refreshPlayerTargets();
  }
}

export const phone = new Phone();

phone.start();
