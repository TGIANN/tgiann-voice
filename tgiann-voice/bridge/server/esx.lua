-- ESX bridge (es_extended 1.9+). Duty: `job.onDuty` where the ESX version has it, else the job counts as on duty.
if VoiceBridge.framework ~= "esx" then return end

local ESX = exports.es_extended:getSharedObject()

local function report(source)
    local xPlayer = ESX.GetPlayerFromId(source)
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

AddEventHandler("esx:playerLoaded", function(source) report(source) end)
AddEventHandler("esx:setJob", function(source) report(source) end)
AddEventHandler("esx:playerLogout", function(source) VoiceBridge.setPlayer(source, nil) end)

VoiceBridge.setItemCounter(function(source, item)
    local count = VoiceBridge.oxItemCount(source, item)
    if count then return count end
    local xPlayer = ESX.GetPlayerFromId(source)
    local entry = xPlayer and xPlayer.getInventoryItem(item)
    return entry and entry.count or 0
end)

VoiceBridge.setUsableItemRegistrar(function(item)
    ESX.RegisterUsableItem(item, function(source) VoiceBridge.useItem(source, item) end)
end)

VoiceBridge.setHandsCheck(function(source)
    if VoiceBridge.blockedByBags(source) then return false end
    return GetEntityHealth(GetPlayerPed(source)) > 0
end)

for _, xPlayer in pairs(ESX.GetExtendedPlayers()) do report(xPlayer.source) end
