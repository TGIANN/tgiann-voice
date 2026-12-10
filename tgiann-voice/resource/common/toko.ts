import { KEYS } from "./voice";

/** TokoVoip names: the resources it is known by, its events and where its player data lives. */
export const TOKO = {
  resources: ["tokovoip_script", "tokovoip", "toko-voip"],
  /** The server's player data event (`Tokovoip:setPlayerData`), also sent by clients for their own shared data. */
  setData: "Tokovoip:setPlayerData",
  /** State bag prefix of shared player data. */
  bag: "toko:",
  radioBag: KEYS.radioChannel,
  /** Longest key and largest value (JSON) of shared player data. */
  maxKey: 64,
  maxData: 1024,
} as const;
