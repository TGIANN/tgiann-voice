import { every } from "../fivem";

/**
 * The local player's often read values, like ox_lib's `cache`: read `cache.ped` instead of calling PlayerPedId() in
 * loops. One 250 ms watcher keeps the ped and the vehicle current (a model change gives a new ped).
 */
export const cache = {
  ped: PlayerPedId(),
  playerId: PlayerId(),
  serverId: GetPlayerServerId(PlayerId()),
  vehicle: false as number | false,
};

function read(): void {
  const ped = PlayerPedId();
  cache.ped = ped;
  cache.vehicle = GetVehiclePedIsIn(ped, false) || false;
}

read();
every(250, read, { name: "player cache" });
