-- SPDX-License-Identifier: GPL-2.0-only
module("luci.controller.g7615ota", package.seeall)

function index()
    local page = entry({"admin", "system", "ota"}, call("show"), "GitHub OTA", 69)
    page.acl_depends = { "luci-mod-system-flash" }
    entry({"admin", "system", "ota", "run"}, post("run"))
end

local function admin()
    if luci.dispatcher.context.authuser == "root" then return true end
    luci.http.status(403, "Forbidden")
    return false
end

local function output(command)
    local text = luci.sys.exec("/bin/ota " .. command .. " 2>&1") or ""
    return (text:gsub("%s+$", ""))
end

local function invoke(command)
    local text = output(command)
    return text ~= "" and text or "ERROR 更新服务没有返回结果"
end

local function address()
    local value = invoke("address")
    if value:match("^https://github%.com/[%w%-]+/[%w._%-]+$") then return value end
    return ""
end

local function valid_digest(value)
    return type(value) == "string" and #value == 64 and value:match("^[0-9a-f]+$")
end

-- Read progress without shelling out, contending with curl or fetching GitHub.
-- These values are for display only. /bin/ota rechecks everything on apply.
local function snapshot()
    local fs = require "nixio.fs"
    local dir = "/tmp/g7615v2-ota/"
    local line = fs.readfile(dir .. "progress", 512)
    if not line then return end
    local phase, build, bytes, digest, pid, reason =
        line:match("^(%u+) (%d+) (%d+) (%x+) (%d+) ([^\r\n]*)\n$")
    local total = tonumber(bytes)
    if not valid_digest(digest) or #build ~= 10 or not total or total < 1048576 or
       total > 100663296 or #pid > 10 then return end
    local state = { phase = phase, build = build, bytes = total, digest = digest, received = 0 }
    if phase == "ERROR" then
        state.message = "ERROR " .. reason
    elseif phase == "BLOCKED" then
        state.warning = reason
    elseif phase == "READY" or phase == "RETRY" then
        if phase == "RETRY" then state.warning = reason end
        local image = fs.stat(dir .. "image.bin")
        if not image or image.size ~= total then return end
        state.received = total
    elseif phase == "PREPARING" or phase == "DOWNLOADING" or phase == "VERIFYING" then
        -- Allow the short handoff from the request process to its worker.
        local stamp = fs.stat(dir .. "progress")
        if stamp and os.time() - stamp.mtime > 3 and not fs.stat("/proc/" .. pid) and
           line == fs.readfile(dir .. "progress", 512) then
            state.phase = "ERROR"
            state.message = "ERROR 下载中断，请重新检查更新。"
        elseif phase == "PREPARING" then
            state.received = 0
        elseif phase == "VERIFYING" then
            state.received = total
        else
            -- curl renames partial just before VERIFYING is published.
            local file = fs.stat(dir .. "partial") or fs.stat(dir .. "image.bin")
            state.received = math.min(total, file and file.size or 0)
        end
    else
        return
    end
    return state
end

local function valid_timer(day, at)
    return type(day) == "string" and (day == "daily" or day:match("^[0-6]$")) and
        type(at) == "string" and at:match("^%d%d:[0-5]%d$") and tonumber(at:sub(1,2)) < 24
end

local function render(message, location, notice)
    local phase, build, bytes, digest = (message or ""):match("^(%u+) (%d+) (%d+) (%x+)$")
    -- A capacity error is recoverable. Re-render only the matching
    -- operation's controls, never a confirmation for a different tab.
    local saved
    if message and message:match("^ERROR ") then
        local state = snapshot()
        if state and (state.phase == "RETRY" or state.phase == "BLOCKED") and
           state.digest == luci.http.formvalue("digest") and
           message == "ERROR " .. state.warning then saved = state end
    end
    local data = saved or (not message and snapshot()) or {
        message = message, phase = phase, build = build, bytes = tonumber(bytes), digest = digest
    }
    data.repository = location or address()
    local enabled, day, at = output("schedule"):match("^([01]) (%w+) (%d%d:%d%d)$")
    if not valid_timer(day, at) then enabled, day, at = "0", "daily", "04:00" end
    data.timer_on, data.timer_day, data.timer_at = enabled == "1", day, at
    data.timer_notice = notice
    luci.http.header("Cache-Control", "no-store")
    luci.template.render("g7615ota", data)
end

function show()
    if admin() then render() end
end

function run()
    if not admin() then return end
    local form = luci.http.formvalue
    local action = form("mode")
    local command
    if action == "progress" then
        local state = snapshot()
        local result = { phase = "STALE" }
        if state and state.digest == form("digest") then
            result = { phase = state.phase, received = state.received, total = state.bytes }
        end
        luci.http.header("Cache-Control", "no-store")
        luci.http.prepare_content("application/json")
        return luci.http.write_json(result)
    elseif action == "schedule" then
        local enabled, day, at = form("enabled"), form("weekday"), form("time")
        if (enabled ~= nil and enabled ~= "1") or not valid_timer(day, at) then
            return render(nil, nil, "ERROR 请选择有效的更新周期和时间。")
        end
        -- Bind consent to the source shown when the page was opened. There
        -- is no HTTP route for the timer worker or an unattended apply.
        local source = form("timer_repository")
        if enabled and (type(source) ~= "string" or #source > 192 or
            not source:match("^https://github%.com/[%w%-]+/[%w._%-]+$")) then
            return render(nil, nil, "ERROR 请刷新页面后重试。")
        end
        local result = invoke("set-schedule " .. (enabled or "0") .. " " .. day .. " " .. at ..
            (enabled and (" " .. luci.util.shellquote(source)) or ""))
        return render(nil, nil, result)
    elseif action == "source" or action == "manual-check" then
        local repo = form("repository")
        if form("public_key") ~= nil or form("trust") ~= nil then
            return render("ERROR 请刷新页面后重试。")
        end
        if action == "source" or repo ~= nil then
            if type(repo) ~= "string" or #repo > 192 or repo:find("[%c]") then
                return render("ERROR 请输入 GitHub 仓库地址。")
            end
            repo = repo:match("^%s*(.-)%s*$")
            if not repo:match("^[%w%._%-%/:]+$") then
                return render("ERROR 请输入 GitHub 仓库地址。")
            end
            if action == "source" or repo ~= address() then
                local result = invoke("source " .. luci.util.shellquote(repo))
                if action == "source" and result == "已保存。" then
                    return render(nil, nil, result)
                end
                if result ~= "已保存。" then return render(result) end
            end
        end
        command = "manual-check"
    elseif action == "clear" then
        local digest = form("digest")
        command = "clear --web" .. (valid_digest(digest) and (" " .. digest) or "")
    elseif action == "download" or action == "apply" then
        local digest = form("digest")
        if not valid_digest(digest) then
            return render("ERROR 请重新检查更新。")
        end
        if action == "download" and form("background") == "1" then
            local result = output("start-download " .. digest)
            if result:match("^ERROR ") then return render(result) end
            -- A detached process can close the CGI pipe without a reply.
            -- Require an actual task with the requested digest before redirecting.
            local state = snapshot()
            if state and state.digest == digest then
                return luci.http.redirect(luci.dispatcher.build_url("admin", "system", "ota"))
            end
            return render("ERROR 未找到下载任务，请重新检查更新。")
        end
        command = action .. " " .. digest
        if action == "apply" then
            if form("confirm") ~= "yes" then return render("ERROR 请先确认升级。") end
            command = command .. " --confirm"
        end
    else
        return render("ERROR 不支持的操作。")
    end
    -- A successful apply keeps the lock until reboot.
    local location = action == "apply" and address() or nil
    render(invoke(command), location)
end
