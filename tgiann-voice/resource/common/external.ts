/**
 * Local events of scripts that route radio or call audio themselves on Mumble; tgiann-voice answers them, so those
 * scripts need no voice files of their own.
 */
export const EXTERNAL = {
  /** A radio script's push-to-talk is held (true) or released. */
  radioPressed: "tgiann-radio-v2:setRadioPressed",
  /** A phone script's `{ [serverId]: true }` the call audio must reach. */
  callTargets: "tgiann-phone:voiceTargets",
} as const;
