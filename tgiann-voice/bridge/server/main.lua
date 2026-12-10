-- Framework bridge, server side. tgiann-voice itself knows no framework: a bridge tells it who a player is
-- (jobs, gangs, duty, name), counts items, registers usable items and says whether a player's hands are free,
-- through the exports listed in README.md ("Framework bridge"). This file picks the framework; esx.lua, qb.lua and
-- qbx.lua each run only when theirs is picked. A server with another framework writes its own file the same way.
--
-- `set tgiann-voice:framework "auto"` (default): the first running one of ai-core, es_extended, qbx_core, kora_core,
-- qb-core. Kora answers as qb-core (zero-based grades in that view), so it uses the QB bridge.
-- ai-core feeds tgiann-voice itself (it also answers as es_extended / qb-core / qbx_core, so it is checked first).
-- "none": no bridge; only public frequencies, no item rules.

local resource = GetCurrentResourceName()

local CANDIDATES = {
    { framework = "aicore", resource = "ai-core" },
    { framework = "esx", resource = "es_extended" },
    -- before qb-core: qbx_core and kora_core provide qb-core
    { framework = "qbx", resource = "qbx_core" },
    { framework = "qb", resource = "kora_core" },
    { framework = "qb", resource = "qb-core" },
}

local function running(name)
    local state = GetResourceState(name)
    return state == "started" or state == "starting"
end

local function pick()
    local wanted = GetConvar("tgiann-voice:framework", "auto")
    if wanted ~= "auto" then return wanted end
    for _, candidate in ipairs(CANDIDATES) do
        if running(candidate.resource) then return candidate.framework end
    end
    return "none"
end

---@class VoiceBridge
---@field framework string esx | qb | qbx | aicore | none
VoiceBridge = { framework = pick() }

local voice = exports[resource]

--- Tells tgiann-voice who a player is; `info` nil when they left their character.
---@param source number
---@param info { name: string, jobs: { name: string, grade: number }[], gangs: { name: string, grade: number }[], dutyJob: string? }?
function VoiceBridge.setPlayer(source, info)
    voice:setPlayerInfo(source, info)
end

---@param counter fun(source: number, item: string): number
function VoiceBridge.setItemCounter(counter)
    voice:setItemCounter(counter)
end

--- `register(item)` registers a usable item with the framework; its use calls `VoiceBridge.useItem(source, item)`.
---@param register fun(item: string)
function VoiceBridge.setUsableItemRegistrar(register)
    voice:setUsableItemRegistrar(register)
end

function VoiceBridge.useItem(source, item)
    voice:useItem(source, item)
end

---@param check fun(source: number): boolean
function VoiceBridge.setHandsCheck(check)
    voice:setHandsCheck(check)
end

--- ox_inventory's count when it runs (also kora_inventory, which answers as ox_inventory), else nil.
---@return number?
function VoiceBridge.oxItemCount(source, item)
    if GetResourceState("ox_inventory") ~= "started" then return nil end
    local ok, count = pcall(function() return exports.ox_inventory:GetItemCount(source, item) end)
    if ok and type(count) == "number" then return count end
    return nil
end

--- Down or cuffed by the common state bags (pma-voice / ai-core / many death and police scripts set them).
function VoiceBridge.blockedByBags(source)
    local state = Player(source).state
    return state.isDead == true or state.dead == true or state.cuffed == true or state.isCuffed == true
        or state.handcuffed == true
end

if VoiceBridge.framework == "none" then
    print(("[%s] no framework bridge: only public frequencies, no item rules"):format(resource))
elseif VoiceBridge.framework ~= "aicore" then
    print(("[%s] framework bridge: %s"):format(resource, VoiceBridge.framework))
end
