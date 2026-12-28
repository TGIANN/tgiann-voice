/** tgiann-voice's own events. */
export const EVENTS = {
  /** server -> client: the radio item was used, open the frequency dialog. */
  openRadio: "tgiann-voice:openRadio",
  /** server -> client: (up) the megaphone is raised or lowered (prop and hold). */
  megaphone: "tgiann-voice:megaphone",
  /** client -> server: the megaphone hold ended (vehicle, weapon, down, item gone). */
  megaphoneDown: "tgiann-voice:megaphoneDown",
  /** client -> server: a range of the settings (1-based). */
  setMode: "tgiann-voice:setMode",
  /** client -> server: a script range on the Mumble backend (metres or null). */
  setRange: "tgiann-voice:setRange",
  /** client -> server: listen to one more frequency (true) or leave it (false). */
  radioChanges: "tgiann-voice:radioChanges",
  /** client -> server: talk on this joined frequency. */
  radioActive: "tgiann-voice:radioActive",
  /** client -> server: phone loudspeaker on / off. */
  setSpeaker: "tgiann-voice:setSpeaker",
  /** server -> client: who a phone loudspeaker adds `{ send, hear }` (server ids). */
  callAudio: "tgiann-voice:callAudio",
  /** server -> client: this player's bars (radio, phone), sent when they change. */
  signal: "tgiann-voice:signal",
  /** server -> client: (id, kind, bars) of a radio talker or call member, for the receiving side's effect. */
  peerSignal: "tgiann-voice:peerSignal",
  /** client -> server: send my bars now (once at the client's start: a change sent before its handler existed is lost). */
  signalSync: "tgiann-voice:signalSync",
  /** client -> server: the origin (x, y) of the interior the player is in, or nothing outside. */
  interior: "tgiann-voice:interior",
  /** server -> client: the jammer item was used, place one in front of the player. */
  jammerPlace: "tgiann-voice:jammerPlace",
  /** client -> server: where the jammer went (x, y, z, heading). */
  jammerPlaced: "tgiann-voice:jammerPlaced",
  /** client -> server: pick this item jammer up. */
  jammerPickup: "tgiann-voice:jammerPickup",
} as const;

/** Frequency joins and leaves go in one request: at most this many changes, at most one request per this many ms. */
export const RADIO_CHANGES = { max: 8, everyMs: 1000 } as const;

/** Script ranges asked by a client: at most one request per this many ms, the last ask wins. */
export const RANGE_EVERY_MS = 1000;

/** Local events other resources listen to: server `(source, kind, bars)`, client `(kind, bars)`. */
export const SIGNAL_CHANGED = "tgiann-voice:signalChanged";

/**
 * pma-voice compatible net and local events, same names and payloads: HUD, radio and phone scripts listen to them,
 * and some send the client -> server ones themselves. Radio events carry the frequency as one extra last argument
 * (listeners that do not expect it ignore it).
 */
export const PMA = {
  setPlayerRadio: "pma-voice:setPlayerRadio",
  setTalkingOnRadio: "pma-voice:setTalkingOnRadio",
  setPlayerCall: "pma-voice:setPlayerCall",
  syncRadioData: "pma-voice:syncRadioData",
  addPlayerToRadio: "pma-voice:addPlayerToRadio",
  removePlayerFromRadio: "pma-voice:removePlayerFromRadio",
  clSetPlayerRadio: "pma-voice:clSetPlayerRadio",
  syncCallData: "pma-voice:syncCallData",
  addPlayerToCall: "pma-voice:addPlayerToCall",
  removePlayerFromCall: "pma-voice:removePlayerFromCall",
  clSetPlayerCall: "pma-voice:clSetPlayerCall",
  setTalkingMode: "pma-voice:setTalkingMode",
  radioActive: "pma-voice:radioActive",
  toggleRadioAnim: "pma-voice:toggleRadioAnim",
  settingsCallback: "pma-voice:settingsCallback",
  playerMuted: "pma-voice:playerMuted",
  registerCustomSubmixes: "pma-voice:registerCustomSubmixes",
} as const;

/** State bag keys: the pma-voice compatible player keys and tgiann-voice's own. */
export const KEYS = {
  /** The range `{ index, distance, mode }` (HUDs read it). */
  proximity: "proximity",
  /** A death script's down flag. */
  dead: "dead",
  backend: "tgiann-voice:backend",
  /** Scripts that bring their own radio / phone effect (`Takeover`). */
  takeover: "tgiann-voice:takeover",
  radioChannel: "radioChannel",
  callChannel: "callChannel",
  muted: "muted",
  /** A player's lasting voice effect: the name of a registered submix. */
  submix: "submix",
  /** The player's phone loudspeaker is on. */
  callSpeaker: "callSpeaker",
  /** The death flag many death scripts set. */
  isDead: "isDead",
  /** true while the player holds the megaphone up (server-written; every client draws the prop locally). */
  megaphone: "tgiann-voice:megaphoneUp",
} as const;
