/** Client helpers. */
export * from "../fivem";
export { GlobalGroup, GlobalKey } from "../fivem/state/globalState";
export { PlayerState } from "../fivem/state/playerState";
export { fromServer, onServerEvent } from "./netEvent";
import { requestAnimDict } from "./streaming";

export { requestAnimDict };
export { requestModel } from "./streaming";
export { cache } from "./cache";
export { Keybind } from "./keybind";
export { attachProp } from "./prop";
export { TickLoop } from "./tickLoop";

/** A notification on screen, drawn by the client bridge with the framework's notify (`bridge/client.lua`). */
export function notify(text: string, type: "info" | "success" | "error") {
  emit(`${GetCurrentResourceName()}:notify`, text, type);
}

/** Plays an animation on the local ped (loads the dictionary, frees it after the task started). */
export async function playAnim(
  dict: string,
  clip: string,
  options: {
    flag?: number;
    blendIn?: number;
    blendOut?: number;
    duration?: number;
  } = {},
): Promise<void> {
  await requestAnimDict(dict);
  TaskPlayAnim(
    PlayerPedId(),
    dict,
    clip,
    options.blendIn ?? 8,
    options.blendOut ?? -8,
    options.duration ?? -1,
    options.flag ?? 49,
    0,
    false,
    false,
    false,
  );
  RemoveAnimDict(dict);
}

let inputId = 0;
const inputs = new Map<number, (value: number | null) => void>();
on(`${GetCurrentResourceName()}:inputResult`, (id: unknown, value: unknown) => {
  const done = typeof id === "number" ? inputs.get(id) : undefined;
  if (!done) return;
  inputs.delete(id as number);
  const n = Number(value);
  done(value === null || value === undefined || !Number.isFinite(n) ? null : n);
});

/**
 * One number from the player: the client bridge shows the dialog (ox_lib's input when it runs, else GTA's keyboard)
 * and answers on `<resource>:inputResult`; null when cancelled.
 */
export function inputNumber(options: {
  title: string;
  label: string;
  min: number;
  max: number;
  placeholder: string;
}): Promise<number | null> {
  const id = ++inputId;
  return new Promise((resolve) => {
    inputs.set(id, resolve);
    emit(`${GetCurrentResourceName()}:input`, id, options);
  });
}
