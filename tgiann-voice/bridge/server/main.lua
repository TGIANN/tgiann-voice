-- Framework bridge, server side. tgiann-voice itself knows no framework: a bridge tells it who a player is
-- (jobs, gangs, duty, name), counts items, registers usable items and says whether a player's hands are free,
-- through the exports listed in README.md ("Framework bridge"). This file picks the framework and attaches its
-- bridge; esx.lua, qb.lua and qbx.lua each add theirs to VoiceBridge.setups. A server with another framework
-- writes its own file the same way.
--
-- `set tgiann-voice:framework "auto"` (default): the first running framework of CANDIDATES. "none": no bridge; only
-- public frequencies, no item rules. A framework that feeds tgiann-voice itself ("aicore") gets no bridge here.
--
-- The bridge follows the framework: it attaches when the framework starts (also after tgiann-voice) and detaches
-- when it stops, so a framework restart never leaves a stale core object behind.

local resource = GetCurrentResourceName()

local CANDIDATES = {
    { framework = "aicore", resource = "ai-core" },
    { framework = "esx", resource = "es_extended" },
    -- before qb-core, which these two also provide
    { framework = "qbx", resource = "qbx_core" },
    { framework = "qb", resource = "kora_core" },
    { framework = "qb", resource = "qb-core" },
}

local WANTED = GetConvar("tgiann-voice:framework", "auto")
local known = { auto = true, none = true }
for _, candidate in ipairs(CANDIDATES) do known[candidate.framework] = true end
if not known[WANTED] then
    print(("[%s] ^1unknown tgiann-voice:framework \"%s\" (auto, esx, qb, qbx, aicore or none): no framework bridge^7"):format(resource, WANTED))
    WANTED = "none"
end

---@class VoiceBridge
---@field framework string esx | qb | qbx | aicore | none: the bridge attached now
---@field resource string? the framework resource it runs on
---@field setups table<string, fun()> each framework file's setup: takes the core object, sets the hooks, reports every player
---@field oxServer boolean? ox_inventory is installed: items are counted only through it (nil while it is stopped)
VoiceBridge = { framework = "none", setups = {} }

local voice = exports[resource]

---Players this bridge reported, so a detach can take them back
---@type table<number, true>
local reported = {}

--- Tells tgiann-voice who a player is; `info` nil when they left their character.
---@param source number
---@param info { name: string, jobs: { name: string, grade: number }[], gangs: { name: string, grade: number }[], dutyJob: string? }?
function VoiceBridge.setPlayer(source, info)
    reported[source] = info and true or nil
    voice:setPlayerInfo(source, info)
end

--- `counter(source, item)` returns how many the player carries, nil when that is unknown (no inventory, an item the
--- server does not define): the item rule does not apply then.
---@param counter fun(source: number, item: string): number?
function VoiceBridge.setItemCounter(counter)
    voice:setItemCounter(counter)
end

--- `move(source, item, delta)` gives (delta > 0) or takes (delta < 0) items, true when the inventory did it.
---@param move fun(source: number, item: string, delta: number): boolean
function VoiceBridge.setItemMover(move)
    voice:setItemMover(move)
end

--- ox_inventory gives or takes items; false when it cannot (stopped, full, not enough).
---@param source number
---@param item string
---@param delta number
---@return boolean
function VoiceBridge.oxMoveItem(source, item, delta)
    if not VoiceBridge.oxRunning() then return false end
    local ok, done = pcall(function()
        if delta > 0 then
            local canCarry = VoiceBridge.export("ox_inventory", "CanCarryItem")
            local addItem = VoiceBridge.export("ox_inventory", "AddItem")
            return canCarry and addItem and canCarry(source, item, delta) and addItem(source, item, delta) == true
        end
        local removeItem = VoiceBridge.export("ox_inventory", "RemoveItem")
        return removeItem and removeItem(source, item, -delta) == true
    end)
    return ok and done == true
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

local reportsCounts = false

--- The framework reports every item count change through `VoiceBridge.itemCountChanged`.
---@param on boolean
function VoiceBridge.setReportsCounts(on)
    reportsCounts = on
    voice:setReportsItemCounts(on)
end

function VoiceBridge.itemCountChanged(source, item, count)
    voice:itemCountChanged(source, item, count)
end

---Export functions by "resource:export", until any resource stops
---@type table<string, function>
local exportRefs = {}

--- `exports[name]:fn` as a plain function (called without self), nil when no resource answers it. CfxLua's own
--- `exports` cache drops a function only when a resource of that name stops, so a name another resource provides
--- would keep a dead function after that resource restarts; this one is looked up again after any resource stops.
---@param name string
---@param fn string
---@return function?
function VoiceBridge.export(name, fn)
    local key = name .. ":" .. fn
    local ref = exportRefs[key]
    if ref then return ref end
    TriggerEvent(("__cfx_export_%s_%s"):format(name, fn), function(found) ref = found end)
    exportRefs[key] = ref
    return ref
end

---Items found defined (a found item stays defined; one not found is asked again, it may be added later)
---Answers per item: true until any resource starts or stops (items come with resources), false for NEGATIVE_FOR ms
---@type table<string, true|integer>
local defined = {}
local NEGATIVE_FOR = 10000

---Items already reported missing since the bridge attached
---@type table<string, true>
local warned = {}

--- Whether the server defines an item, by the framework's `check`. A missing item is said once in the console; its
--- item rule does not apply.
---@param item string
---@param check fun(item: string): boolean
---@return boolean
function VoiceBridge.isDefined(item, check)
    local cached = defined[item]
    if cached == true then return true end
    if cached and GetGameTimer() < cached then return false end
    local ok, result = pcall(check, item)
    if ok and result == true then
        defined[item] = true
        return true
    end
    defined[item] = GetGameTimer() + NEGATIVE_FOR
    if not warned[item] then
        warned[item] = true
        print(("[%s] the inventory has no \"%s\" item: its item rule does not apply until it does"):format(resource, item))
    end
    return false
end

--- Whether ox_inventory answers (or a resource that provides it).
function VoiceBridge.oxRunning()
    return GetResourceState("ox_inventory") == "started"
end

--- ox_inventory's item definition check.
---@param item string
---@return boolean
function VoiceBridge.oxDefines(item)
    local items = VoiceBridge.oxRunning() and VoiceBridge.export("ox_inventory", "Items")
    return items and items(item) ~= nil or false
end

--- ox_inventory's count; nil when it cannot answer (stopped, item not defined).
---@param source number
---@param item string
---@return number?
function VoiceBridge.oxItemCount(source, item)
    if not VoiceBridge.oxRunning() or not VoiceBridge.isDefined(item, VoiceBridge.oxDefines) then return nil end
    local getItemCount = VoiceBridge.export("ox_inventory", "GetItemCount")
    if not getItemCount then return nil end
    local ok, count = pcall(getItemCount, source, item)
    if ok and type(count) == "number" then return count end
    return nil
end

--- Down or cuffed by the common state bags (many death and police scripts set them).
function VoiceBridge.blockedByBags(source)
    local state = Player(source).state
    return state.isDead == true or state.dead == true or state.cuffed == true or state.isCuffed == true
        or state.handcuffed == true
end

local function running(name)
    local state = GetResourceState(name)
    return state == "started" or state == "starting"
end

---@return { framework: string, resource: string }?
local function pick()
    for _, candidate in ipairs(CANDIDATES) do
        if (WANTED == "auto" or WANTED == candidate.framework) and running(candidate.resource) then return candidate end
    end
    return nil
end

--- Takes back what the attached bridge gave tgiann-voice. A framework that feeds tgiann-voice itself keeps what it
--- set (tgiann-voice drops it when that framework stops).
local function detach()
    if VoiceBridge.framework ~= "none" and VoiceBridge.framework ~= "aicore" then
        voice:setItemCounter(nil)
        voice:setItemMover(nil)
        voice:setHandsCheck(nil)
        voice:setUsableItemRegistrar(nil)
        if reportsCounts then VoiceBridge.setReportsCounts(false) end
        for source in pairs(reported) do VoiceBridge.setPlayer(source, nil) end
    end
    VoiceBridge.framework, VoiceBridge.resource, VoiceBridge.oxServer = "none", nil, nil
end

local announced = false
---A framework whose setup failed, not tried again until it starts again
local failed

--- Attaches the bridge of the running framework (nothing when it already runs).
local function attach()
    local candidate = pick()
    if candidate and (candidate.resource == VoiceBridge.resource or candidate.resource == failed) then return end
    detach()
    defined, warned = {}, {}
    if not candidate then
        if not announced then print(("[%s] no framework bridge: only public frequencies, no item rules"):format(resource)) end
        announced = true
        return
    end
    announced = true
    VoiceBridge.framework, VoiceBridge.resource = candidate.framework, candidate.resource
    VoiceBridge.oxServer = GetResourceState("ox_inventory") ~= "missing"
    local setup = VoiceBridge.setups[candidate.framework]
    if setup then
        local ok, err = pcall(setup)
        if not ok then
            print(("[%s] ^1the %s bridge failed to attach: %s^7"):format(resource, candidate.framework, err))
            detach()
            failed = candidate.resource
            return
        end
    end
    if candidate.framework ~= "aicore" then
        print(("[%s] framework bridge: %s (%s)"):format(resource, candidate.framework, candidate.resource))
    end
end

-- In onServerResourceStart / Stop the resource's state (and the names it provides) has settled, and a started
-- resource's exports answer. Any start or stop: items may have come or gone, and a framework running under a name
-- another resource provides stops with that resource.
AddEventHandler("onServerResourceStart", function(name)
    exportRefs, defined = {}, {}
    if name == resource then return end
    if name == failed then failed = nil end
    attach()
end)

AddEventHandler("onServerResourceStop", function(name)
    exportRefs, defined = {}, {}
    if name == resource then return end
    if name == failed then failed = nil end
    if VoiceBridge.resource and not running(VoiceBridge.resource) then detach() end
    attach()
end)

AddEventHandler("playerDropped", function()
    reported[source] = nil
end)

-- after every bridge file of this resource has loaded
CreateThread(attach)
