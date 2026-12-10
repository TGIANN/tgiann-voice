import { PMA } from "common";
import { state } from "./state";

// The voice config for scripts that ask (`voiceModes` as { distance, label } pairs).
on(PMA.settingsCallback, (cb: unknown) => {
  if (typeof cb === "function")
    cb({ voiceModes: state.settings.modes.map((m) => [m.distance, m.label]) });
});
