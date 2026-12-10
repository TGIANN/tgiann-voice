import { EVENTS, PMA } from "common";
import { FULL_BARS } from "common/signal";
import { barsOf, cutOff } from "../bars";
import type { Router } from "../routing/router";
import { describeMembers, table, type Members } from "./members";

/** Every phone call's members, with the call events: a snapshot to the one joining, deltas to the members. */
export class CallMembers {
  private readonly calls = new Map<number, Members>();

  constructor(private readonly router: Router) {}

  /** Members of a call (empty when none). */
  members(channel: number): ReadonlyMap<number, boolean> {
    return this.calls.get(channel) ?? new Map();
  }

  /** The joiner and the members also learn each other's phone bars when below full (the clients' weak signal effect). */
  join(source: number, channel: number): void {
    let members = this.calls.get(channel);
    if (!members) this.calls.set(channel, (members = new Map()));
    const bars = barsOf(source, "phone");
    for (const member of members.keys()) {
      emitNet(PMA.addPlayerToCall, member, source);
      if (bars < FULL_BARS)
        emitNet(EVENTS.peerSignal, member, source, "phone", bars);
    }
    members.set(source, false);
    emitNet(PMA.syncCallData, source, table(members));
    for (const member of members.keys()) {
      const theirs = barsOf(member, "phone");
      if (member !== source && theirs < FULL_BARS)
        emitNet(EVENTS.peerSignal, source, member, "phone", theirs);
    }
    if (!cutOff(source, "phone")) this.router.callJoin(source, channel);
  }

  leave(source: number, channel: number): void {
    const members = this.calls.get(channel);
    if (!members) return;
    for (const member of members.keys())
      emitNet(PMA.removePlayerFromCall, member, source);
    members.delete(source);
    if (members.size === 0) this.calls.delete(channel);
    if (!cutOff(source, "phone")) this.router.callLeave(source, channel);
  }

  describe(): string[] {
    return describeMembers("call", this.calls);
  }
}
