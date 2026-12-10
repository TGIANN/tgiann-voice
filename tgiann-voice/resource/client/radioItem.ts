import { inputNumber, onServerEvent } from "lib/client";
import { CHANNEL_MAX } from "common/channel";
import { Locale } from "common";
import { EVENTS } from "common/voice";
import { radio } from "./radio";
import { state } from "./state";

/**
 * The radio item's client half (kora_voice, GPL-3.0): the frequency dialog after a use (joining is the server's call;
 * the server takes a player off the radio when the item is gone).
 */
let open = false;

onServerEvent(EVENTS.openRadio, async () => {
  if (open) return;
  open = true;
  try {
    const channel = await inputNumber({
      title: Locale("RADIO_DIALOG_TITLE"),
      label: Locale("RADIO_DIALOG_FREQUENCY"),
      min: 0,
      max: CHANNEL_MAX,
      placeholder: String(state.radioChannel),
    });
    if (channel === null || channel < 0 || channel > CHANNEL_MAX) return;
    radio.setChannel(channel);
  } finally {
    open = false;
  }
});
