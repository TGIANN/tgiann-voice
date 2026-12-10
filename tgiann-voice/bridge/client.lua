-- Client bridge: draws tgiann-voice's notifications and its one input dialog (the radio frequency) with whatever the
-- server runs. ox_lib first, then the framework's own notify, then GTA's feed and keyboard.

local resource = GetCurrentResourceName()

local function running(name)
    return GetResourceState(name) == "started"
end

---@param text string
---@param kind "info" | "success" | "error"
local function notify(text, kind)
    if running("ox_lib") then
        exports.ox_lib:notify({ description = text, type = kind == "info" and "inform" or kind })
    elseif running("es_extended") then
        TriggerEvent("esx:showNotification", text, kind)
    elseif running("qb-core") or running("qbx_core") or running("kora_core") then
        TriggerEvent("QBCore:Notify", text, kind == "info" and "primary" or kind)
    else
        BeginTextCommandThefeedPost("STRING")
        AddTextComponentSubstringPlayerName(text)
        EndTextCommandThefeedPostTicker(false, false)
    end
end

-- Both the server's notifications (net) and the client code's own (local emit).
RegisterNetEvent(("%s:notify"):format(resource), notify)

--- GTA's keyboard: the typed text, nil when cancelled.
local function keyboard(title, placeholder)
    AddTextEntry("TGIANN_VOICE_INPUT", title)
    DisplayOnscreenKeyboard(1, "TGIANN_VOICE_INPUT", "", placeholder or "", "", "", "", 10)
    while UpdateOnscreenKeyboard() == 0 do Wait(0) end
    if UpdateOnscreenKeyboard() ~= 1 then return nil end
    return GetOnscreenKeyboardResult()
end

---@param id number
---@param options { title: string, label: string, min: number, max: number, placeholder: string }
AddEventHandler(("%s:input"):format(resource), function(id, options)
    -- the answer always goes back, also when the dialog fails (the caller waits for it)
    local ok, value = pcall(function()
        if running("ox_lib") then
            local values = exports.ox_lib:inputDialog(options.title, {
                { type = "number", label = options.label, min = options.min, max = options.max, precision = 2, placeholder = options.placeholder },
            })
            return values and values[1]
        end
        return tonumber(keyboard(options.title, options.placeholder))
    end)
    if not ok then print(("[%s] ^1the input dialog failed: %s^7"):format(resource, value)) end
    TriggerEvent(("%s:inputResult"):format(resource), id, ok and value or nil)
end)
