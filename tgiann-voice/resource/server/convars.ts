import { createLogger } from "lib/shared";
import { ResourceName } from "common";
import { SETTINGS_DEFAULTS } from "./defaults";

const log = createLogger(ResourceName);

type Key = keyof typeof SETTINGS_DEFAULTS;

/** pma-voice's cfg convars and the panel setting each one seeds. */
const CONVARS: Array<{
  name: string;
  keys: Key[];
  read: (raw: string) => unknown;
}> = [
  { name: "voice_defaultVoiceMode", keys: ["defaultMode"], read: int },
  { name: "voice_enableProximityCycle", keys: ["cycle"], read: flag },
  { name: "voice_enableRadios", keys: ["radio"], read: flag },
  { name: "voice_enablePhones", keys: ["phone"], read: flag },
  { name: "voice_defaultRadioVolume", keys: ["radioVolume"], read: volume },
  { name: "voice_defaultPhoneVolume", keys: ["phoneVolume"], read: volume },
  { name: "voice_defaultCallVolume", keys: ["phoneVolume"], read: volume },
  {
    name: "voice_enableSubmix",
    keys: ["radioSubmix", "phoneSubmix"],
    read: flag,
  },
  { name: "voice_enableRadioAnim", keys: ["radioAnim"], read: flag },
  {
    name: "voice_disableVehicleRadioAnim",
    keys: ["radioAnimInVehicle"],
    read: (raw) => !flag(raw),
  },
  { name: "voice_syncPlayerNames", keys: ["syncNames"], read: flag },
];

function int(raw: string): number | undefined {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 6 ? n : undefined;
}

function flag(raw: string): boolean {
  return raw === "1" || raw === "true";
}

/** pma-voice took 0-100; a float like 0.3 (old pma) means 30. */
function volume(raw: string): number | undefined {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return Math.round(Math.min(100, n <= 1 && raw.includes(".") ? n * 100 : n));
}

const same = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * pma-voice's convars from the cfg files: a convar that is set replaces a setting the file leaves at its built-in
 * default (or leaves out), so servers moving from pma-voice keep their cfg; a value written in the file wins.
 */
export function applyConvars(
  settings: Record<string, unknown>,
): Record<string, unknown> {
  const out = { ...settings };
  for (const convar of CONVARS) {
    const raw = GetConvar(convar.name, "");
    if (raw === "") continue;
    const value = convar.read(raw);
    if (value === undefined) {
      log.warn(`${convar.name} "${raw}" is not a valid value, ignored`);
      continue;
    }
    for (const key of convar.keys) {
      if (key in out && !same(out[key], SETTINGS_DEFAULTS[key])) continue;
      if (same(value, SETTINGS_DEFAULTS[key])) continue;
      out[key] = value;
      log.info(`${key} set from the cfg convar ${convar.name} (${raw})`);
    }
  }
  return out;
}
