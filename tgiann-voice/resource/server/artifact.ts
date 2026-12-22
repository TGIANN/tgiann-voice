import { createLogger } from "lib/shared";
import { isEnhanced, ResourceName } from "common";

const log = createLogger(ResourceName);

/**
 * The oldest Legacy build checked to name the calling resource in `GetInvokingResource()`. Older ones (seen on 25770)
 * name tgiann-voice itself: effect and item takeovers throw, and hooks, jammers and towers outlive the script that
 * added them.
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
    `This server artifact (${build}) is too old and not supported: radio and phone scripts that bring their own effect fail on it. Update to the recommended artifact (at least ${MIN_BUILD}) and restart the server.`,
  );
