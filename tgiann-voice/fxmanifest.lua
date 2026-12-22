name 'tgiann-voice'
author 'TGIANN'
version '1.0.2'
license 'GPL-3.0-only'
description 'Proximity voice, radio and phone calls on FiveM Legacy (Mumble) and FiveM Enhanced (server voice channels), stands in for pma-voice'
repository 'https://github.com/TGIANN/tgiann-voice'
fx_version 'cerulean'
games { 'gta5', 'gta5enhanced' }
node_version '22'

dependencies {
	'/onesync',
}

client_scripts {
	'dist/client.js',
	'bridge/client.lua',
}

-- The bundle first: the bridges call its exports while they load.
server_scripts {
	'dist/server.js',
	'bridge/server/main.lua',
	'bridge/server/esx.lua',
	'bridge/server/qb.lua',
	'bridge/server/qbx.lua',
}

files {
	'locales/*.json',
	'data/settings.json',
	'data/channels.json',
}

-- Everything stays readable on the Cfx.re Portal: the script is open source.
escrow_ignore {
	'*.lua',
	'**/*.lua',
}

provide 'pma-voice'
provide 'mumble-voip'
provide 'tokovoip'
provide 'toko-voip'
provide 'tokovoip_script'
