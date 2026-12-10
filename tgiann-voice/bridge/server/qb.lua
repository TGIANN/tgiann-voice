-- QBCore bridge; also for frameworks that provide qb-core with the same events and zero-based grades.

local QBCore

local function attached() return VoiceBridge.framework == "qb" end

local function report(source)
    local player = QBCore.Functions.GetPlayer(source)
    if not player then return VoiceBridge.setPlayer(source, nil) end
    local data = player.PlayerData
    local job, gang, char = data.job or {}, data.gang or {}, data.charinfo or {}
    local gangs = {}
    if gang.name and gang.name ~= "none" then
        gangs[1] = { name = gang.name, grade = gang.grade and gang.grade.level or 0 }
    end
    VoiceBridge.setPlayer(source, {
        name = ("%s %s"):format(char.firstname or "", char.lastname or ""),
        jobs = job.name and { { name = job.name, grade = job.grade and job.grade.level or 0 } } or {},
        gangs = gangs,
        dutyJob = job.onduty and job.name or nil,
    })
end

AddEventHandler("QBCore:Server:PlayerLoaded", function(player) if attached() then report(player.PlayerData.source) end end)
AddEventHandler("QBCore:Server:OnJobUpdate", function(source) if attached() then report(source) end end)
AddEventHandler("QBCore:Server:OnGangUpdate", function(source) if attached() then report(source) end end)
AddEventHandler("QBCore:Server:SetDuty", function(source) if attached() then report(source) end end)
AddEventHandler("QBCore:Server:OnPlayerUnload", function(source) if attached() then VoiceBridge.setPlayer(source, nil) end end)

--- QBCore's shared item list (ox_inventory is asked directly).
---@param item string
---@return boolean
local function itemDefined(item)
    return VoiceBridge.isDefined(item, function(name) return QBCore.Shared.Items[name:lower()] ~= nil end)
end

VoiceBridge.setups.qb = function()
    QBCore = assert(VoiceBridge.export("qb-core", "GetCoreObject"), "qb-core has no GetCoreObject")()

    VoiceBridge.setItemCounter(function(source, item)
        if VoiceBridge.oxServer then return VoiceBridge.oxItemCount(source, item) end
        if not itemDefined(item) then return nil end
        local player = QBCore.Functions.GetPlayer(source)
        local entry = player and player.Functions.GetItemByName(item)
        return entry and (entry.amount or entry.count) or 0
    end)

    VoiceBridge.setItemMover(function(source, item, delta)
        if VoiceBridge.oxServer then return VoiceBridge.oxMoveItem(source, item, delta) end
        local player = QBCore.Functions.GetPlayer(source)
        if not player then return false end
        if delta > 0 then return player.Functions.AddItem(item, delta) == true end
        return player.Functions.RemoveItem(item, -delta) == true
    end)

    VoiceBridge.setUsableItemRegistrar(function(item)
        QBCore.Functions.CreateUseableItem(item, function(source) VoiceBridge.useItem(source, item) end)
    end)

    VoiceBridge.setHandsCheck(function(source)
        if VoiceBridge.blockedByBags(source) then return false end
        local player = QBCore.Functions.GetPlayer(source)
        local meta = player and player.PlayerData.metadata or {}
        return not (meta.isdead or meta.inlaststand or meta.ishandcuffed)
    end)

    for _, source in pairs(QBCore.Functions.GetPlayers()) do report(source) end
end
