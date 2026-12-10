import { isRecord } from "lib/shared";

/** The resources that bring their own radio / phone effect or own the `radio` item; empty = tgiann-voice's. */
export interface Takeover {
  radio: string[];
  phone: string[];
  radioItem: string[];
}
export type TakeoverKind = keyof Takeover;
export const TAKEOVER_KINDS: readonly TakeoverKind[] = [
  "radio",
  "phone",
  "radioItem",
];

const owners = (v: unknown): string[] =>
  Array.isArray(v)
    ? v.filter((name): name is string => typeof name === "string" && !!name)
    : [];

export const parseTakeover = (v: unknown): Takeover | undefined =>
  isRecord(v)
    ? {
        radio: owners(v.radio),
        phone: owners(v.phone),
        radioItem: owners(v.radioItem),
      }
    : undefined;
