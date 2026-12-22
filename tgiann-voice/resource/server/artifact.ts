import { createLogger } from "lib/shared";
import { isEnhanced, ResourceName } from "common";

const log = createLogger(ResourceName);

/**
 * The oldest Legacy build checked to name the calling resource in `GetInvokingResource()`. Older ones (seen on 25770)
 * name tgiann-voice itself, so nothing an export caller owns works: effect and item takeovers, hooks, jammers, towers.
 */
const MIN_BUILD = 38055;

/** The build in the `version` convar ("FXServer-master SERVER v1.0.0.25770 win32"), null when it holds none. */
function serverBuild(): number | null {
  const build = /v\d+\.\d+\.\d+\.(\d+)/.exec(GetConvar("version", ""))?.[1];
  return build === undefined ? null : Number(build);
}

const build = serverBuild();
// Enhanced counts its builds separately
if (!isEnhanced && build !== null && build < MIN_BUILD)
  log.error(
    `This server artifact (${build}) is too old: radio and phone scripts cannot work with ${ResourceName} on it. Update to the recommended artifact (${MIN_BUILD} or newer) and restart the server.`,
  );
