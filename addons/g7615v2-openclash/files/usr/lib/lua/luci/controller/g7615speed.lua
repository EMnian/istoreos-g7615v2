-- SPDX-License-Identifier: GPL-2.0-only
module("luci.controller.g7615speed", package.seeall)

function index()
    -- Authenticated LuCI POST with the existing session's CSRF token. No menu.
    entry({"admin", "network", "g7615speed"}, post("measure"))
end

local dir = "/var/run/g7615-wanspeed/"
local active = { connecting = true, download = true, upload = true }

local function response(result)
    luci.http.header("Cache-Control", "no-store")
    luci.http.prepare_content("application/json")
    luci.http.write_json(result)
end

local function fail(reason)
    return response({ phase = "error", error = reason })
end

local function snapshot()
    local fs = require "nixio.fs"
    local raw = fs.readfile(dir .. "state", 1024)
    local state = raw and require("luci.jsonc").parse(raw)
    if type(state) ~= "table" or type(state.id) ~= "string" or
       not state.id:match("^%d+$") or not state.phase then return nil end
    -- The worker has a 30 s watchdog. Do not keep polling an abandoned run.
    local age = require("nixio").sysinfo().uptime * 1000 - tonumber(state.id)
    if active[state.phase] and age > 31000 then
        return { phase = "error", error = "interrupted", id = state.id }
    end
    state.wait = math.max(0, math.ceil((15000 - age) / 1000))
    return state
end

function measure()
    if luci.dispatcher.context.authuser ~= "root" then
        luci.http.status(403, "Forbidden")
        return
    end
    local action = luci.http.formvalue("action")
    local result
    if action == "start" then
        local wan = luci.util.ubus("network.interface.wan", "status", {})
        local dev = wan and wan.up and wan.l3_device
        if type(dev) ~= "string" or #dev > 15 or not dev:match("^[%w_.%-]+$") or dev == "lo" then
            return fail("wan")
        end
        -- Only the interface reported by netifd is passed to the worker.
        result = luci.sys.exec("/usr/libexec/g7615v2/wan-speed " .. luci.util.shellquote(dev))
        if result ~= "started\n" and result ~= "busy\n" and result ~= "cooldown\n" then
            return fail("worker")
        end
    elseif action ~= "status" and action ~= "cancel" then
        luci.http.status(400, "Bad Request")
        return fail("request")
    end
    local state = snapshot()
    if not state then return fail("interrupted") end
    if action ~= "start" and state.id ~= luci.http.formvalue("id") then
        return fail("replaced")
    end
    if action == "cancel" and active[state.phase] then
        -- Match the specific job even if it finishes just before this write.
        if not require("nixio.fs").writefile(dir .. "stop", state.id .. "\n") then
            return fail("worker")
        end
    end
    if result == "cooldown\n" then state.cooldown = true end
    return response(state)
end
