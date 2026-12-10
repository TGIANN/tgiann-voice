-- QBCore bridge; also Kora (kora_core answers as qb-core with the same events and zero-based grades).
if VoiceBridge.framework ~= "qb" then return end

local QBCore = exports["qb-core"]:GetCoreObject()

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

AddEventHandler("QBCore:Server:PlayerLoaded", function(player) report(player.PlayerData.source) end)
AddEventHandler("QBCore:Server:OnJobUpdate", function(source) report(source) end)
AddEventHandler("QBCore:Server:OnGangUpdate", function(source) report(source) end)
AddEventHandler("QBCore:Server:SetDuty", function(source) report(source) end)
AddEventHandler("QBCore:Server:OnPlayerUnload", function(source) VoiceBridge.setPlayer(source, nil) end)

VoiceBridge.setItemCounter(function(source, item)
    local count = VoiceBridge.oxItemCount(source, item)
    if count then return count end
    local player = QBCore.Functions.GetPlayer(source)
    local entry = player and player.Functions.GetItemByName(item)
    return entry and (entry.amount or entry.count) or 0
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
