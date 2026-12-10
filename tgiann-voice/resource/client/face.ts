import { cache, every, requestAnimDict } from "lib/client";
import { state } from "./state";

/**
 * Talking players move their mouths (whip_voice client/main.lua, LGPL-3.0): every 500 ms each talking player within
 * 30 m gets the `mic_chatter` facial clip, and one that stopped the resting face once.
 */
const RANGE = 30;
const TALK = { dict: "mp_facial", clip: "mic_chatter" };
const REST = {
  dict: "facials@gen_male@variations@normal",
  clip: "mood_normal_1",
};
let moving = new Set<number>();
let loaded = false;

async function load(): Promise<void> {
  try {
    await requestAnimDict(TALK.dict);
    await requestAnimDict(REST.dict);
    loaded = true;
  } catch {
    loaded = false;
  }
}

function faces(): void {
  if (!loaded) return;
  const [x = 0, y = 0, z = 0] = GetEntityCoords(cache.ped, false);
  const talking = new Set<number>();
  for (const player of GetActivePlayers() as number[]) {
    if (!NetworkIsPlayerTalking(player)) continue;
    const ped = GetPlayerPed(player);
    const [px = 0, py = 0, pz = 0] = GetEntityCoords(ped, false);
    if (Math.hypot(px - x, py - y, pz - z) > RANGE) continue;
    talking.add(ped);
    PlayFacialAnim(ped, TALK.clip, TALK.dict);
  }
  for (const ped of moving)
    if (!talking.has(ped) && DoesEntityExist(ped))
      PlayFacialAnim(ped, REST.clip, REST.dict);
  moving = talking;
}

void load();
const job = every(500, faces, {
  active: state.settings.talkingFace,
  name: "talking faces",
});
state.onSettings(() => job.set(state.settings.talkingFace));
