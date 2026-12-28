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

local function invoke(command)
    local text = luci.sys.exec("/bin/ota " .. command .. " 2>&1") or ""
    text = text:gsub("%s+$", "")
    return text ~= "" and text or "ERROR 更新服务没有返回结果"
end

local function address()
    local value = invoke("address")
    if value:match("^https://github%.com/[%w%-]+/[%w._%-]+$") then return value end
    return ""
end

local function render(message, location)
    local phase, build, bytes, digest = (message or ""):match("^(%u+) (%d+) (%d+) (%x+)$")
    luci.http.header("Cache-Control", "no-store")
    luci.template.render("g7615ota", {
        repository = location or address(), message = message, phase = phase,
        build = build, bytes = tonumber(bytes), digest = digest
    })
end

function show()
    if admin() then render() end
end

function run()
    if not admin() then return end
    local form = luci.http.formvalue
    local action = form("mode")
    local command
    if action == "source" or action == "manual-check" then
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
                if action == "source" or result ~= "已保存。" then return render(result) end
            end
        end
        command = "manual-check"
    elseif action == "clear" then
        command = action
    elseif action == "download" or action == "apply" then
        local digest = form("digest")
        if type(digest) ~= "string" or #digest ~= 64 or not digest:match("^[0-9a-f]+$") then
            return render("ERROR 请重新检查更新。")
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
