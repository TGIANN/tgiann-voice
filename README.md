# TGIANN Voice

Proximity voice, radio and phone calls for FiveM. Runs on FiveM Legacy (Mumble) and on FiveM for GTA V Enhanced (server voice channels), and stands in for pma-voice: scripts written for pma-voice keep working without changes.

Free and open source (GPL-3.0). Works with ESX, QBCore, Qbox and Kora out of the box, and with any other framework through a small bridge file.

![One voice resource for proximity, radio, calls, megaphone, cell signal and jammers](docs/images/architecture.svg)

## Features

- Proximity voice with up to 6 ranges; the active range is in pma-voice's `proximity` state bag, so HUDs keep working.
- Radio: several frequencies at once, one to talk on, frequency spans locked to jobs, gangs or on-duty players, talk animation sets, mic clicks, radio sound effect.
- Phone calls with a loudspeaker (people around hear both sides) and a phone sound effect.
- Usable `radio` item (frequency dialog) and `megaphone` item (longer range while held, prop in the hand).
- Cell signal for the radio and calls: towers, dead zones and interiors give 0 to 4 bars; a weak signal makes the voice quieter and breaks it up, no signal cuts it. Ships with the towers and dead zones of the whole map.
- Jammers: a usable `jammer` item puts one on the ground that cuts the radio and calls around it; scripts can add their own.
- Admin mute that survives a reconnect, script ranges, custom submixes.
- The server owns all voice state: clients ask, the server checks and writes.
- Radio and phone scripts can bring their own effects, their own `radio` item and their own Mumble routing through a few exports.

## Installation

1. Download `tgiann-voice.zip` from the [latest release](https://github.com/TGIANN/tgiann-voice/releases/latest) and unzip it into your `resources` folder.
2. Remove `pma-voice` (and any other voice resource) from the server.
3. Add `ensure tgiann-voice` to `server.cfg`, before every resource that uses voice (phone, radio, HUD).
4. OneSync must be on.
5. A current server artifact: the recommended build or newer on FiveM (Legacy), any build on FiveM for GTA V Enhanced. Old artifacts are not supported: below 38055 the server console says so at start, and radio and phone scripts that bring their own effect fail with `call it from the script that takes it over`.

The release zip is built and ready, no build tools needed. The source builds with `bun install && bun run build` in `tgiann-voice/`.

## Configuration

- `data/settings.json`: ranges, radio, phone, items, sound effects. Every field is described in `data/schemas/settings.schema.json`; editors such as VS Code show the descriptions and check the values.
- `data/channels.json`: frequency spans and who may join them, for example:

  ```json
  {
    "police": { "label": "Police", "from": 1, "to": 10, "jobs": ["police", "sheriff"], "onDuty": true },
    "ballas": { "label": "Ballas", "from": 20, "to": 20, "gangs": ["ballas"] }
  }
  ```

  A frequency outside every span is public. `onDuty` defaults to true when jobs are listed.
- pma-voice's convars still work (`voice_defaultVoiceMode`, `voice_enableRadios`, `voice_defaultRadioVolume`, `voice_enableSubmix`, `voice_enableRadioAnim`, ...): a convar fills a setting that `settings.json` leaves at its default.
- `setr tgiann-voice:locale "en"`: the language, a file in `locales/`. Translations are welcome.
- `set tgiann-voice:framework "auto"`: which framework bridge runs (`esx`, `qb`, `qbx` or `none`); `auto` picks the running framework. The bridge attaches when the framework starts, also after TGIANN Voice, and lets go when it stops.
- `data/signal.json`: the cell towers and dead zones (`data/schemas/signal.schema.json`). The signal is off by default: turn on `signalPhone` and / or `signalRadio` in `settings.json`. Jammers are on by default; the `jammer*` settings set their radius, battery and what they block. `jammerPerPlayer` is how many one player keeps down at once; there is no limit for the whole server, and jammers scripts add (`addJammer`) do not count.
- Item rules (radio, megaphone) apply only to items the inventory defines: the console says so at start when `radio` is missing.

Restart the resource after editing these files. A framework or admin panel resource can also change the config live through the `setConfig` export (below).

### Commands

Restricted by ACE, as in pma-voice:

```cfg
add_ace group.admin command.muteply allow
add_ace group.admin command.voicedebug allow
```

- `/muteply <id> [seconds]`: mute or unmute a player (default 900 seconds).
- `/voicedebug`: prints every player's voice state to the server console, with their signal bars and every jammer.

## For developers

### pma-voice compatibility

TGIANN Voice provides `pma-voice` (and `mumble-voip`, `tokovoip`), answers pma-voice's client and server exports under both names, and sends and accepts pma-voice's events with the same payloads. Its own exports add several radio frequencies, script ranges, loudspeakers and submixes: see `resource/server/exports.ts` and `resource/client/exports.ts`.

### TokoVoip compatibility

Scripts written for TokoVoip work without TeamSpeak: TGIANN Voice answers `exports.tokovoip_script` (also `tokovoip`, `toko-voip`) and TokoVoip's events on Mumble.

- Channels: up to 100, or joined with `radio = true`, a channel is a radio frequency; every joined frequency is heard (up to the `maxRadioChannels` setting) and the last joined is talked on (`setPlayerData(id, "radio:channel", ch)` switches). A higher channel is a call. Joins and leaves made close together are sent as one request, removes of channels the client does not hear are decided by the server, every ask reaches the server in the order it was made, and only what really changes counts against the limit, so a script switching channels in a loop (or leaving 1 to 100 before a join) is never cut short.
- Calls from a client (`addPlayerToRadio(150)` on the client, or a server sending `TokoVoip:addPlayerToRadio` to a client) are joined only when a phone script allows them with `addCallCheck`, or with the `clientCalls` setting on; a server script's `TriggerEvent("TokoVoip:addPlayerToRadio", ch, serverId)` always joins.
- Client exports: `addPlayerToRadio(channel, radio?)`, `removePlayerFromRadio(channel)`, `isPlayerInChannel(channel)`, `setRadioVolume(dB)` (0 full, -6 half), `getPlayerData(serverId, key)`, `setPlayerData(serverId, key, data, shared?)`, `refreshAllPlayerData()`, `SetTokoProperty(key, value)` (`radioEnabled`, `radioAnim`).
- Player data: `voip:talking`, `voip:mode` (1 normal = the default range, 2 whisper = the range below it, 3 shout = the range above it), `radio:channel`, `radio:talking` and `voip:pluginStatus` (always 3) come from the voice itself; setting your own `voip:mode` or `radio:channel` changes the range or the talked-on frequency. Other keys stay on the client, or with `shared` go to every client through the player's state bag `toko:<key>`: key up to 64 characters, value up to 256 bytes of JSON, 32 different keys per player per session (a removed key keeps its place), an unchanged value is not sent again. A shared value is checked again (shape and size) when it is read, because a client can write its own bag. `set sv_stateBagStrictMode true` in the server config stops that, and is recommended: TGIANN scripts write every bag on the server, so they keep working with it. Like any state bag it reaches the clients that have the player in scope (nearby), where TokoVoip sent it to everyone.
- Events: client `TokoVoip:addPlayerToRadio`, `TokoVoip:removePlayerFromRadio`, `TokoVoip:setRadioVolume`, `Tokovoip:setPlayerData`; server `TokoVoip:addPlayerToRadio(channel, serverId, radio?)`, `TokoVoip:removePlayerFromRadio(channel, serverId)`, `TokoVoip:removePlayerFromAllRadio(serverId)`, `Tokovoip:setPlayerData(serverId, key, data, shared)`. From a server script they act on the player given; sent by a client they act only on that client, through the same checks and rate as TGIANN Voice's own requests (a client cannot put another player in a channel or take them out, which TokoVoip allowed).
- Not carried over: TeamSpeak settings, the blocking screen, `updateVoipTargetPed` (spectating), `radioClickMaxChannel` (the radio / call boundary is 100), the `onPlayerJoinChannel` / `onPlayerLeaveChannel` events and TokoVoip's own keybinds (TGIANN Voice's keys are used).

### Radio and phone scripts

A radio or phone script with its own sound, item or routing tells TGIANN Voice so; each of these goes back when that script stops.

Call them when your script starts and again whenever `tgiann-voice` starts (it may start after your script, and a restart of TGIANN Voice forgets the client side's voice targets):

```lua
local function useVoice()
    if GetResourceState("tgiann-voice") ~= "started" then return end
    exports["tgiann-voice"]:useOwnEffect("radio")
    exports["tgiann-voice"]:useOwnRadioItem()
end
CreateThread(useVoice)
AddEventHandler("onServerResourceStart", function(name)
    if name == "tgiann-voice" then useVoice() end
end)
```

Several scripts may hold the same kind; TGIANN Voice's own goes back when the last of them gives it back or stops. A script that gives the radio item back and takes it again later registers its own item again afterwards.

| Export | Side | What it does |
|---|---|---|
| `useOwnEffect(kind, on)` | server | `kind` `"radio"` or `"phone"`: the script applies its own effect, TGIANN Voice's stays off. `on = false` gives it back. |
| `useOwnRadioItem(on)` | server | The script owns the `radio` item: TGIANN Voice does not register it and its item rule is off. `on = false` gives it back. Call it before registering your item, so yours is the last registration. |
| `setVoiceTargets(players)` | client | For a script that routes its own audio on Mumble: the players who must hear this player (a list of server ids or a `{ [serverId] = true }` table), kept in the voice target until the next call; `nil` or empty clears it. |

### Signal and jammers

![Bars around a tower, a jammer cuts them to 0, a voice uses the lower bars of both ends](docs/images/signal.svg)

![A jammer placed on the ground with its pick-up prompt](docs/images/jammer.jpg)

The server measures every player's bars (0 to 4) for the radio and for calls from where they stand: the best tower that carries the kind, minus the interior penalty or the highest dead zone penalty; inside a jammer of that kind, 0. A voice reaches a listener with the lower bars of the two ends: 4 is full volume, 3 to 1 get quieter (`signalVolumes`), 1 also gets a broken filter, 0 is silent. With no radio signal the player cannot talk on the radio.

| Export | Side | What it does |
|---|---|---|
| `getPlayerSignal(source, kind)` | server | Bars of `"radio"` or `"phone"`; without `kind`, `{ radio, phone }`. |
| `setSignalTowers({ towers, zones })` | server | Your script's towers and dead zones (same rows as `data/signal.json`, `kinds` on both). A kind any script gives towers for uses the scripts' towers and zones; the other kind keeps the file's. `nil` takes yours back, and it goes when your script stops. |
| `addJammer({ x, y, z, radius, radio, phone, prop, minutes })` | server | A jammer owned by your script; returns its id. `radius`, `radio` and `phone` default to the settings, `prop = true` draws the jammer model, `minutes` (0 = until removed) is its battery. It goes when your script stops. |
| `removeJammer(id)`, `getJammers()` | server | Removes one of your jammers; lists every jammer. |
| `getSignal(kind)` | client | This player's bars, as above. |

The events `tgiann-voice:signalChanged` tell other resources about a change: on the server `(source, kind, bars)`, on the client `(kind, bars)`.

Towers, jammers and settings a script gives belong to the running copy of TGIANN Voice: give them again in `onServerResourceStart` when `tgiann-voice` starts. Jammers placed from the item stay across a restart.

The `jammer` item (placed in front of the player, picked up with E) has to exist in your inventory, the same way as the `radio` item: name `jammer`, usable, about 1.5 kg.

The features turn on and off through `setConfig`, for example `exports['tgiann-voice']:setConfig({ settings = { signalPhone = true, jammer = false } })`.

On FiveM for GTA V Enhanced the server cuts the audio of a player without signal; the weak signal volume and filter need the client's Mumble natives, so they work on Legacy (and on Enhanced only with `sv_mumble`).

### Framework bridge

TGIANN Voice knows no framework itself. A bridge tells it who a player is and what they carry through these server exports of `tgiann-voice`. The built-in bridges are in `bridge/server/` (`esx.lua`; `qb.lua` for QBCore and Kora; `qbx.lua`), attached by `main.lua`. For another framework, copy one and change the calls. What a resource gives through these exports (functions, players) is dropped when that resource stops.

| Export | What it does |
|---|---|
| `setPlayerInfo(source, info)` | `info = { name, jobs = {{ name, grade }}, gangs = {{ name, grade }}, dutyJob }` when the player's character loads or changes (job, grade, duty, gang); `nil` when they leave the character. Grades start at 0. `dutyJob` is the job they are on duty in (`nil` when off duty); a framework without duty sends the job itself. |
| `setItemCounter(fn(source, item) -> count)` | How many of an item the player carries; `nil` when that is unknown (an item the inventory does not define, an inventory that cannot answer): the item rule does not apply then. Without a counter, item rules do not apply. |
| `setItemMover(fn(source, item, delta) -> boolean)` | Gives (`delta` > 0) or takes (`delta` < 0) items; `true` only when the inventory did it. The `jammer` item needs it (placing takes the item, picking up gives it back). |
| `setUsableItemRegistrar(fn(item))` | Registers a usable item with the framework; using it calls `useItem(source, item)`. |
| `useItem(source, item)` | A player used an item registered above. |
| `setHandsCheck(fn(source) -> boolean)` | `false` while the player is dead, down or cuffed (no megaphone then). |
| `setReportsItemCounts(on)`, `itemCountChanged(source, item, count)` | Optional, for an inventory that reports count changes; without them, item loss is checked on a timer. |

On the client, `bridge/client.lua` shows TGIANN Voice's notifications and its frequency dialog (ox_lib when it runs, else the framework's notify, else GTA's own).

### Config export

`exports['tgiann-voice']:setConfig({ settings = { ... }, channels = { ... } })` replaces the given settings keys and / or all frequency spans for every player at once; `getConfig()` returns the config in use. Clients receive it in GlobalState, one key per setting (`tgiann-voice:setting:<key>`) and per span (`tgiann-voice:channel:<id>`), so a change sends only what changed.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Credits

- [pma-voice](https://github.com/AvarianKnight/pma-voice) (GPL-3.0): the API, events and Mumble model this resource stays compatible with.
- [kora_voice](https://github.com/KoraFiveM/kora_voice) (GPL-3.0): the radio item flow.
- whip_voice (LGPL-3.0): the megaphone.

## License

GPL-3.0-only, see [LICENSE](LICENSE).
