export const ResourceName = GetCurrentResourceName();
export const ResourceContext = IsDuplicityVersion() ? "server" : "client";
export const isClient = ResourceContext === "client";
export const isServer = ResourceContext === "server";
/**
 * The server runs FiveM for GTA V Enhanced: FXServer sets the `gamename` convar to `gta5enhanced` there and leaves it
 * unset on Legacy. Server only: a client cannot tell (no `gamename`, `GetGameName()` is `fivem`), it reads the
 * server's backend instead.
 */
export const isEnhanced =
  isServer && GetConvar("gamename", "") === "gta5enhanced";
