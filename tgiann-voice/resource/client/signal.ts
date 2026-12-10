import { cache, every, onServerEvent } from "lib/client";
import { EVENTS, SIGNAL_CHANGED } from "common/voice";
import {
  FULL_BARS,
  isSignalKind,
  SIGNAL_KINDS,
  type SignalKind,
} from "common/signal";
import { isServerId } from "./members";
import { state } from "./state";

const toBars = (v: unknown): number | null =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= FULL_BARS
    ? v
    : null;

/**
 * Signal bars from the server: this player's own (`signal`) and those of the radio talkers and call members heard
 * (`peerSignal`, the talk event). A voice reaches this client with the lower bars of both ends; `effects` turns that
 * into volume, the broken filter at 1 bar and silence at 0. This client only reports the interior it is in.
 */
class Signal {
  readonly own: Record<SignalKind, number> = {
    radio: FULL_BARS,
    phone: FULL_BARS,
  };
  private readonly peers = new Map<
    number,
    Partial<Record<SignalKind, number>>
  >();
  private readonly ownListeners: Array<
    (kind: SignalKind, bars: number) => void
  > = [];
  private readonly peerListeners: Array<(id: number) => void> = [];

  start(): void {
    onServerEvent(
      EVENTS.signal,
      {
        args: ([radio, phone]) => {
          const r = toBars(radio);
          const p = toBars(phone);
          return r === null || p === null ? null : [r, p];
        },
      },
      (radio, phone) => this.setOwn({ radio, phone }),
    );
    onServerEvent(
      EVENTS.peerSignal,
      {
        args: ([id, kind, bars]) => {
          const b = toBars(bars);
          return isServerId(id) && isSignalKind(kind) && b !== null
            ? [id, kind, b]
            : null;
        },
      },
      (id, kind, bars) => this.setPeer(id, kind, bars),
    );
  }

  /** The bars a player's voice of this kind reaches this client with. */
  quality(id: number, kind: SignalKind): number {
    return Math.min(this.own[kind], this.peers.get(id)?.[kind] ?? FULL_BARS);
  }

  /** A talker's own bars of a kind as the server sent them (full when none came). */
  peer(id: number, kind: SignalKind): number {
    return this.peers.get(id)?.[kind] ?? FULL_BARS;
  }

  setPeer(id: number, kind: SignalKind, bars: number): void {
    if (id === cache.serverId) return;
    const entry = this.peers.get(id) ?? {};
    if (entry[kind] === bars) return;
    if (bars === FULL_BARS) delete entry[kind];
    else entry[kind] = bars;
    if (Object.keys(entry).length === 0) this.peers.delete(id);
    else this.peers.set(id, entry);
    for (const listener of this.peerListeners) listener(id);
  }

  /** A player left the call or every frequency: their bars are sent again when they come back. */
  forget(id: number, kind: SignalKind): void {
    this.setPeer(id, kind, FULL_BARS);
  }

  /** Runs after this player's bars of a kind changed. */
  onOwn(listener: (kind: SignalKind, bars: number) => void): void {
    this.ownListeners.push(listener);
  }

  /** Runs after a talker's bars changed. */
  onPeer(listener: (id: number) => void): void {
    this.peerListeners.push(listener);
  }

  private setOwn(next: Record<SignalKind, number>): void {
    for (const kind of SIGNAL_KINDS) {
      if (this.own[kind] === next[kind]) continue;
      this.own[kind] = next[kind];
      for (const listener of this.ownListeners) listener(kind, next[kind]);
      emit(SIGNAL_CHANGED, kind, next[kind]);
    }
  }
}

export const signal = new Signal();
signal.start();
emitNet(EVENTS.signalSync);

/** The interior this player is in, told to the server only when it changes (a dead zone may be one interior). */
let interior = 0;
const interiorJob = every(
  1000,
  () => {
    const now = GetInteriorFromEntity(cache.ped);
    if (now === interior) return;
    interior = now;
    if (now === 0) return emitNet(EVENTS.interior, null);
    const [origin] = GetInteriorLocationAndNamehash(now);
    emitNet(EVENTS.interior, origin[0] ?? 0, origin[1] ?? 0);
  },
  { active: false, name: "signal interior" },
);

function updateInteriorJob(): void {
  const on = state.settings.signalRadio || state.settings.signalPhone;
  if (on && !interiorJob.running) interior = -1;
  interiorJob.set(on);
}
updateInteriorJob();
state.onSettings(updateInteriorJob);
