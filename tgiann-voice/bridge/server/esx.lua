-- ESX bridge (es_extended 1.9+). Duty: `job.onDuty` where the ESX version has it, else the job counts as on duty.

local ESX

local function attached() return VoiceBridge.framework == "esx" end

local function report(source, xPlayer)
    xPlayer = xPlayer or ESX.GetPlayerFromId(source)
    if not xPlayer then return VoiceBridge.setPlayer(source, nil) end
    local job = xPlayer.getJob()
    local onDuty = job.onDuty ~= false
    VoiceBridge.setPlayer(source, {
        name = xPlayer.getName(),
        jobs = { { name = job.name, grade = job.grade } },
        gangs = {},
        dutyJob = onDuty and job.name or nil,
    })
end

AddEventHandler("esx:playerLoaded", function(source) if attached() then report(source) end end)
AddEventHandler("esx:setJob", function(source) if attached() then report(source) end end)
AddEventHandler("esx:playerLogout", function(source) if attached() then VoiceBridge.setPlayer(source, nil) end end)

---ESX's own inventory reports its counts (no custom inventory set)
local ownInventory = false

AddEventHandler("esx:onAddInventoryItem", function(source, item, count)
    if attached() and ownInventory then VoiceBridge.itemCountChanged(source, item, count) end
end)
AddEventHandler("esx:onRemoveInventoryItem", function(source, item, count)
    if attached() and ownInventory then VoiceBridge.itemCountChanged(source, item, count) end
end)

--- ESX's own item list, or the custom inventory ESX is set to use (ox_inventory is asked directly).
---@param item string
---@return boolean
local function itemDefined(item)
    return VoiceBridge.isDefined(item, function(name) return ESX.GetItemLabel(name) ~= nil end)
end

VoiceBridge.setups.esx = function()
    ESX = assert(VoiceBridge.export("es_extended", "getSharedObject"), "es_extended has no getSharedObject")()
    -- the shared object's copy of every player is never read here
    ESX.Players = nil

    VoiceBridge.setItemCounter(function(source, item)
        if VoiceBridge.oxServer then return VoiceBridge.oxItemCount(source, item) end
        if not itemDefined(item) then return nil end
        local xPlayer = ESX.GetPlayerFromId(source)
        if not xPlayer then return 0 end
        local entry = xPlayer.getInventoryItem(item)
        return entry and entry.count or 0
    end)

    VoiceBridge.setItemMover(function(source, item, delta)
        if VoiceBridge.oxServer then return VoiceBridge.oxMoveItem(source, item, delta) end
        local xPlayer = ESX.GetPlayerFromId(source)
        if not xPlayer then return false end
        if delta > 0 then
            if not xPlayer.canCarryItem(item, delta) then return false end
            xPlayer.addInventoryItem(item, delta)
            return true
        end
        local entry = xPlayer.getInventoryItem(item)
        if not entry or (entry.count or 0) < -delta then return false end
        xPlayer.removeInventoryItem(item, -delta)
        return true
    end)

    VoiceBridge.setUsableItemRegistrar(function(item)
        ESX.RegisterUsableItem(item, function(source) VoiceBridge.useItem(source, item) end)
    end)

    VoiceBridge.setHandsCheck(function(source)
        if VoiceBridge.blockedByBags(source) then return false end
        return GetEntityHealth(GetPlayerPed(source)) > 0
    end)

    ownInventory = not VoiceBridge.oxServer and ESX.GetConfig().CustomInventory == false
    if ownInventory then VoiceBridge.setReportsCounts(true) end

    for _, xPlayer in pairs(ESX.GetExtendedPlayers()) do report(xPlayer.source, xPlayer) end
end
