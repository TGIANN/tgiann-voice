import { fromServer } from "lib/client";
import { EXTERNAL, PMA } from "common";
import { parseMembers } from "./members";
import { retarget } from "./retarget";
import { state } from "./state";

/**
 * A radio script that routes its own audio on Mumble: while its key is held its members stay in the voice target.
 * Its local `syncRadioData` event carries them (a server event to tgiann-voice always comes with a frequency).
 */
on(EXTERNAL.radioPressed, (pressed: unknown) => {
  state.externalRadioPressed = pressed === true;
  retarget();
});
on(PMA.syncRadioData, (members: unknown) => {
  if (fromServer()) return;
  state.externalRadio.clear();
  for (const id of parseMembers(members)?.keys() ?? [])
    state.externalRadio.add(id);
  if (state.externalRadioPressed) retarget();
});
