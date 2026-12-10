-- Qbox bridge (qbx_core). Every job and gang a player holds counts; on duty only in the primary job.

local function attached() return VoiceBridge.framework == "qbx" end

local function report(source)
    local player = exports.qbx_core:GetPlayer(source)
    if not player then return VoiceBridge.setPlayer(source, nil) end
    local data = player.PlayerData
    local jobs, gangs = {}, {}
    for name, grade in pairs(data.jobs or {}) do jobs[#jobs + 1] = { name = name, grade = grade } end
    for name, grade in pairs(data.gangs or {}) do gangs[#gangs + 1] = { name = name, grade = grade } end
    if #jobs == 0 and data.job and data.job.name then
        jobs[1] = { name = data.job.name, grade = data.job.grade and data.job.grade.level or 0 }
    end
    if #gangs == 0 and data.gang and data.gang.name and data.gang.name ~= "none" then
        gangs[1] = { name = data.gang.name, grade = data.gang.grade and data.gang.grade.level or 0 }
    end
    local char = data.charinfo or {}
    VoiceBridge.setPlayer(source, {
        name = ("%s %s"):format(char.firstname or "", char.lastname or ""),
        jobs = jobs,
        gangs = gangs,
        dutyJob = data.job and data.job.onduty and data.job.name or nil,
    })
end

AddEventHandler("QBCore:Server:PlayerLoaded", function(player) if attached() then report(player.PlayerData.source) end end)
AddEventHandler("QBCore:Server:OnJobUpdate", function(source) if attached() then report(source) end end)
AddEventHandler("QBCore:Server:OnGangUpdate", function(source) if attached() then report(source) end end)
AddEventHandler("QBCore:Server:SetDuty", function(source) if attached() then report(source) end end)
AddEventHandler("qbx_core:server:onGroupUpdate", function(source) if attached() then report(source) end end)
AddEventHandler("QBCore:Server:OnPlayerUnload", function(source) if attached() then VoiceBridge.setPlayer(source, nil) end end)

VoiceBridge.setups.qbx = function()

    VoiceBridge.setItemCounter(VoiceBridge.oxItemCount)
    VoiceBridge.setItemMover(VoiceBridge.oxMoveItem)

    VoiceBridge.setUsableItemRegistrar(function(item)
        exports.qbx_core:CreateUseableItem(item, function(source) VoiceBridge.useItem(source, item) end)
    end)

    VoiceBridge.setHandsCheck(function(source)
        if VoiceBridge.blockedByBags(source) then return false end
        local player = exports.qbx_core:GetPlayer(source)
        local meta = player and player.PlayerData.metadata or {}
        return not (meta.isdead or meta.inlaststand or meta.ishandcuffed)
    end)

    for _, data in pairs(exports.qbx_core:GetPlayersData()) do report(data.source) end
end
