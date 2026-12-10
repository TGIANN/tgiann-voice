export interface KeybindOptions {
  /** Stable id without spaces; the mapping command is `+<name>`. */
  name: string;
  /** Shown in GTA's key settings. */
  description: string;
  defaultKey?: string;
  /** Input mapper: "keyboard" (default), "MOUSE_BUTTON", "PAD_DIGITALBUTTON". */
  defaultMapper?: string;
  allowInPauseMenu?: boolean;
  onPressed?: () => void;
  onReleased?: () => void;
}

/** A key the player can rebind in GTA's settings (RegisterKeyMapping); no per-frame key polling. */
export class Keybind {
  readonly name: string;
  private pressed = false;

  constructor(private readonly options: KeybindOptions) {
    this.name = options.name;
    const command = options.name;
    RegisterCommand(`+${command}`, () => this.press(true), false);
    RegisterCommand(`-${command}`, () => this.press(false), false);
    RegisterKeyMapping(
      `+${command}`,
      options.description,
      options.defaultMapper ?? "keyboard",
      options.defaultKey ?? "",
    );
    // The +/- commands are internal; keep them out of chat suggestions.
    setTimeout(() => {
      emit("chat:removeSuggestion", `/+${command}`);
      emit("chat:removeSuggestion", `/-${command}`);
    }, 500);
  }

  private press(down: boolean): void {
    // Only a press is ignored in the pause menu: a release there still ends the hold (no stuck key)
    if (down && !this.options.allowInPauseMenu && IsPauseMenuActive()) return;
    this.pressed = down;
    if (down) this.options.onPressed?.();
    else this.options.onReleased?.();
  }

  /** Whether the key is held now. */
  get isPressed(): boolean {
    return this.pressed;
  }
}
