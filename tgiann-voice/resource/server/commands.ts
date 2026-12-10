import { createLogger } from "lib/shared";
import { Locale, ResourceName } from "common";
import type { Groups } from "./groups/groups";
import type { Mutes } from "./mute";
import type { Players } from "./players";
import { router } from "./routing/backend";
import type { Router } from "./routing/router";
import { groups, mutes, players } from "./state";

const log = createLogger(ResourceName);

/** Admin commands: pma-voice's `/muteply` and the voice state dump. */
export function registerCommands(
  players: Players,
  groups: Groups,
  mutes: Mutes,
  router: Router,
): void {
  // Restricted commands: ACE `command.muteply` / `command.voicedebug` (pma-voice's way; add_ace group.admin command.muteply allow).
  RegisterCommand(
    "muteply",
    (source: number, args: string[]) => {
      const target = Number(args[0]);
      const seconds = args[1] === undefined ? 900 : Number(args[1]);
      if (!Number.isInteger(target) || !GetPlayerName(String(target)) || !Number.isFinite(seconds)) {
        const usage = `/muteply <${Locale("COMMAND_P_ID")}> [${Locale("COMMAND_P_SECONDS")}]`;
        if (source > 0) emitNet("chat:addMessage", source, { args: [Locale("COMMAND_MUTE"), usage] });
        else log.warn(usage);
        return;
      }
      mutes.toggle(target, source, seconds);
    },
    true,
  );
  emit("chat:addSuggestion", "/muteply", Locale("COMMAND_MUTE"), [
    { name: "id", help: Locale("COMMAND_P_ID") },
    { name: "seconds", help: Locale("COMMAND_P_SECONDS") },
  ]);

  RegisterCommand(
    "voicedebug",
    () => {
      log.info(`backend ${router.backend}`);
      for (const p of players.all())
        log.info(
          `${p.source}: range ${p.distance} m (mode ${p.mode}) radio ${p.radio} [${[...p.radios].join(",")}] call ${p.call}${p.speaker ? " speaker" : ""}${p.muted ? " muted" : ""}`,
        );
      for (const line of [...groups.describe(), ...router.describe()])
        log.info(line);
    },
    true,
  );
}

registerCommands(players, groups, mutes, router);
