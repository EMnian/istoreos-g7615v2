# G7615V2 构建与来源

本次构建号为 `2026123102`，目标为 `zte/zx279133` 下的 `zte_g7615v2`。本仓库包含移植配置、构建脚本、设备升级检查、网页终端和 OTA 代码。每个版本的源码可在对应 Release 下的 GitHub 源码归档中下载。

## 锁定的源代码

| 组件 | 版本及来源 |
| --- | --- |
| iStoreOS | [1face012db](https://github.com/istoreos/istoreos/tree/1face012db45c60465ee7c038e192989dcc06d05) |
| ZWRT | [357a899b0b](https://github.com/fxfall/ZWRT/tree/357a899b0bf523a15bd54599cfa7c78432c957d7) |
| OpenONU | [r22 · 233d68ff4c](https://github.com/OpenONU/OpenONU/tree/233d68ff4cac388f5f2771e16e7750dc91735ceb) · 7.4 补丁基础和手动无线控制器源文件 |
| Linux | [7.4](https://cdn.kernel.org/pub/linux/kernel/v7.x/linux-7.4.tar.xz) · 镜像和模块版本 `7.4.0`，归档摘要见[锁定配置](config/sources.env) |
| 软件包与 feeds | [锁定的 feeds](config/feeds.conf)、[构建配置](buildinfo/config.buildinfo)、[镜像包清单](buildinfo/firmware.manifest)及[对应配方、下载文件与校验值](buildinfo/package-inventory.tsv) |
| OpenClash | [v0.48.002](https://github.com/vernesong/OpenClash/tree/e553e82e01c697aefbe1555261a503f425e00ccd) |
| Mihomo | [v1.19.36 对应源码](https://github.com/MetaCubeX/mihomo/tree/d3dadabf36a8bc9b957f3b023e2b41d47cc17cd0)及[上游 Release](https://github.com/MetaCubeX/mihomo/releases/tag/v1.19.36) |
| QuickStart | [0.19.4 源码](https://github.com/istoreos/quickstart/tree/9d9c0b799fe2ab4cf25b089947d8fa49cdb12ea9)、[上游归档](https://github.com/istoreos/quickstart/releases/tag/v0.19.4)、[后端配方](https://github.com/linkease/nas-packages/blob/1e53acb0dcabb64f820022bd33ae4b002c2f783c/network/services/quickstart/Makefile)、[LuCI 配方](https://github.com/linkease/nas-packages-luci/tree/bea57739e0943da2441cc7afb2b5ab1ad42257eb/luci/luci-app-quickstart)、[MIT 许可](notices/QuickStart-MIT) |
| ucode | [b885dd0f](https://github.com/jow-/ucode/tree/b885dd0fe1e974551fb1233ca5f3aa74d80b74d9)，合入 [ZWRT c9490ad3](https://github.com/fxfall/ZWRT/commit/c9490ad367f407a55de41030f2a29d3936d25c07) 的 [r6 补丁与配方](variants/ucode-r6/) |
| 网页终端 | [ttyd 1.7.7](https://github.com/tsl0922/ttyd/tree/1.7.7) 和[本项目修改](addons/ttyd/) |

## 2026123102 改动与验证

首页「网络流量 → 测速」由路由器执行国内公网测速。QuickStart 前后端更新至 0.19.4-r1。构建时核对后端 ARM64 程序和前端资源，首页模板引入本项目的[测速窗口](addons/quickstart/wan-speedtest.htm)。实现和流量限制见[首页测速](#首页测速)。

[FTTR 补丁](variants/fttr-g1612/omci-send.patch)适配 [ZWRT 4304a4b6](https://github.com/fxfall/ZWRT/commit/4304a4b6c8844bfe64fecde65e15421a2b2c5129) 的本地发送失败处理。`zte-fttrd` 更新至 1.0.0-r40，`luci-app-zte-fttr` 更新至 1.0.0-r19。未成功发出的 OMCI 请求不计入从猫的丢包和超时统计。界面将本地配置发送失败单独显示。轮询、业务下发、配置和 LOID 发送异常均有模拟测试。

与 3101 对比，348 个包中仅 6 个版本变化。完整 FIT、内核模块、默认网络配置和升级脚本相同。隔离 ARM64 验证覆盖电口 WAN、FTTR 桥接、上行 PON 关闭、离线设备移除和服务重启。通过 31 项升级回归和 12 个旧版客户端的签名、手动及定时预检。所有升级测试拦截了实际写入。

[回环测试](tests/test-wan-speed.py)在 ASan 和 UBSan 下核对计量、部分失败、取消和路由选择。[LuCI 集成测试](tests/test-wan-luci.sh)在镜像用户空间使用真实登录会话、模拟 WAN 和[回环节点](tests/wan-speed-fixture.h)，覆盖重复点击、停止和无外网场景。回环测试结果不能代表家庭宽带速度。限量公网验证通过系统分流连通南京电信，未在 G7615V2 实机测试满速或刷写。

| 内容 | SHA-256 |
| --- | --- |
| sysupgrade，56,381,750 字节 | `672c2855522537e44b1d06e25237fccaa30a5aaf4a1cc3c42e49125e0c6a8c2c` |
| 内核 FIT | `355d29b21ffa63abc22facf1162b0b9a6e76577228b5718a025f43009942fcaa` |
| quickstart-binary-0.19.4.tar.gz | `9b3d55a158bcd5efa0da3f4584d8023cbfff18d64dfd40fb0320f9c81be90705` |

## 2026123101 改动与验证

[移除离线设备补丁](variants/fttr-g1612/service-ui/forget.patch)更新 `zte-fttrd` 至 1.0.0-r39、`luci-app-zte-fttr` 至 1.0.0-r18。页面确认状态与序列号，守护进程复核后清理对应 UCI 节。待提交的设置、状态变为活跃或存在其他配置依赖时会拒绝移除。成功后可再次发现设备，无需重启 FTTR 服务。

QuickStart 前后端更新至 0.18.1-r1。ucode 更新至 r6，沿用原来的 20230711 ABI。包清单共 348 项，仅本次的 15 个包升级。沿用 3008 的 FIT、内核模块、网络默认配置和 NAND 升级结构。

隔离 ARM64 环境运行正式包中的守护进程及 LuCI RPC。验证只移除指定的离线设备，保留另一条记录，拒绝待提交配置，服务重启后也不会从 UCI 重载已移除设备。通过手机浏览器回归、真实 HTTP 资源及只读 RPC 检查、31 项原生升级回归。还未在实体从光猫上执行删除。

| 内容 | SHA-256 |
| --- | --- |
| sysupgrade | `113efe617117d7542dbf234bd87af170fefe7de87efcf91700151f0a8933b86b` |
| 内核 FIT | `355d29b21ffa63abc22facf1162b0b9a6e76577228b5718a025f43009942fcaa` |

## 2026123008 的 FTTR 与 PON 改动

[组装脚本](variants/fttr-g1612/prepare-all.py)按锁定版本生成软件包。[构建脚本](scripts/configure-tree.sh)调用[缓存版本工具](scripts/luci_cache.py)，给 FTTR、无线管理和 PON 的 LuCI 资源版本附加构建号，保留其他页面原有的资源版本。

| 软件包 | 本版 | 改动 |
| --- | --- | --- |
| luci-app-zte-fttr | 1.0.0-r17 | [组网概览与诊断](variants/fttr-g1612/service-ui/layout.patch)展示所选房间的上下行光路、从猫列表、网口状态和近期事件 |
| luci-app-zte-pon | 3.0.0-r46 | [光口接入](variants/fttr-g1612/service-ui/pon-layout.patch)与 FTTR 使用一致的内容宽度、间距和窄屏布局 |
| zte-fttr-dhcp-guard | 1.0.0-r5 | [地址诊断](variants/fttr-g1612/dhcp/package/files/dhcp.js)调整显示布局，保留原有 DHCP 服务和过滤规则 |

[版本比对](variants/fttr-g1612/verify-candidate.py)核对了 348 个软件包。与 2026123007 相比，只有上表 3 个包的版本变化。FIT、ARM64 Image、设备树、内核模块、默认配置、升级程序和服务保持一致。保留 427 份内核补丁。根文件系统内容变化限于 7 个网页资源、LuCI 视图模板、构建号和 APK 元数据。

从最终镜像提取网页资源，在 [Argon 主题测试](variants/fttr-g1612/service-ui/test-argon.mjs)中核对不同窗口宽度、深浅色和多种从猫状态。82 张截图与同一批模拟数据下的预览逐字节相同。[浏览器测试](variants/fttr-g1612/service-ui/test-optics-ui.mjs)覆盖从 3007 缓存进入 3008 的情况。另在[隔离网桥](variants/fttr-g1612/dhcp/test-netns.sh)核对 DHCP 统计与过滤，使用[回环测试](variants/fttr-g1612/service-ui/test-arm64-web.sh)核对 HTTP 资源。

对 10 个旧版 ARM64 客户端的隔离副本执行原生预检、手动和定时 OTA 测试。使用模拟分区并拦截最终写入。尚未在实机上刷写本版。

| 内容 | SHA-256 |
| --- | --- |
| sysupgrade | `8b095b7559e7f05052d63b2e66d682e1ced023768ee0403169fa64838a95f332` |
| 解压后的 ARM64 Image | `cca83b5d1dd97f669035514992beb1516c8f6ec0e3238d7bdc7c7d5547b4f75d` |
| DTB | `021276ff250ac52d0aaa1833de84055ee0265ebf11a78eef6877779eed9bfb45` |

### 沿用的 FTTR 服务与诊断

- [光回传和端口诊断](variants/fttr-g1612/service-ui/health.patch)复用室内光口 BIP 计数，显示最近最多 60 秒的增量和实际采样时长。重新建立基线、采样中断超过 6 秒或突发信号过少时，等待重新采样。读取状态不调用会清零的 `onu_stats`。每台从猫独立记录失联和 MIB 上传或业务下发重试耗尽事件，服务重启后清空。ME 11 端口信息超过 90 秒显示待确认。浏览器按固定字段生成诊断报告，见[导出测试](variants/fttr-g1612/service-ui/test-health.mjs)。
- [单台设备核对](variants/fttr-g1612/dhcp/package/files/dhcp.js)按 MAC 对比主路由的 IPv4 租约。租约覆盖主机各网络，无法据此确认房间或实际网关。报文计数仍按网桥汇总。
- [无线核对](variants/fttr-g1612/mesh/packages/luci-app-zte-mesh/root/usr/share/rpcd/ucode/luci.zte_mesh)仅在所选两个频段的名称、密码和认证方式一致时合并配置。对已配对的直连从猫，管理员可核对近期报告中的同名无线网络和信道。核对结果只在本次控制器运行期间有效，不能用来验证对端密码。
- [业务下发检查](variants/fttr-g1612/omci-fix.patch)区分光口注册和配置完成。清单不全或关键桥接配置被拒时标出异常，保留现有转发机会。仅在指定 G1612 上启用额外检查后，才会在清单失败时立即重读一次，仍不完整且满足条件时再等 15 秒重读最后一次。最终失败会暂停本轮配置。
- [从猫设置](variants/fttr-g1612/settings/settings.patch)按权限与完整序列号限制目标。可选 ME47 回读核对桥口。启用 [VEIP 透明 VLAN](variants/fttr-g1612/veip.patch)时增加 ME171 的关联、标签类型与三条规则的回读。中途失败可能留下部分配置，未确认时不会自动反复写入。IPTV VLAN 仅作本地记录。
- [组网界面](variants/fttr-g1612/service-ui/basic.patch)默认保留 FTTR 开关和保存按钮，复杂参数按需展开。[业务状态](variants/fttr-g1612/service-ui/service.patch)核对实际桥接、上次掉线原因和历史租约。
- [无线控制器](variants/fttr-g1612/mesh/controller.patch)支持两个频段分别选择 LAN 配置，纯 WPA3 不自动回落。仅在管理员确认后的 60 秒内允许指定兼容节点申请所选网络的名称与密码。地址本身无法证明节点身份。收到同名网络报告也无法核验密码。手动引导依赖 AP 状态、无线能力和终端选择。主机发起引导还需 AP 开启 BSS Transition，见 [WNM 构建改动](variants/fttr-g1612/enable-wnm.sh)。
- [地址诊断](variants/fttr-g1612/dhcp/package/files/dhcp.js)提供临时计数，统计主机软件桥可见的 DHCPv4 申请和两个方向的应答。可选[应答过滤](variants/fttr-g1612/dhcp/package/files/fttr-dhcp-guard)对全部从猫生效，仅在确认下游均不应提供 DHCPv4 时启用。统计和过滤均默认关闭。

## 2026123003 的客户端改动

[OTA 程序](addons/g7615v2-openclash/files/bin/ota)、[LuCI 控制器](addons/g7615v2-openclash/files/usr/lib/lua/luci/controller/g7615ota.lua)和[页面模板](addons/g7615v2-openclash/files/usr/lib/lua/luci/view/g7615ota.htm)负责下载、复核、交互和进度。旧版在检查保留配置空间前就移除了待确认状态，检查失败时，固件仍占用内存。新版只在提交前撤下确认入口。可恢复的失败保留固件及重试入口，校验失败的文件不会继续用于安装。

- 下载前与确认时都将 `sysupgrade -b -` 的输出直接交给 `wc -c`。预估阶段不在设备上另存压缩包，也不将配置发给浏览器。已缓存的镜像已从实时可用量中扣除，复检时无需重复预留。
- 下载和备份期间只计算当前可用内存。预计服务退出后的峰值时，才将一个经核实的 OpenClash 核心所独占的匿名脏页下界的 75% 计入。按内存映射分开计算，在只有汇总值时保守估算。固件继续保留解包、两份压缩配置、内存文件系统及原生内存保护余量。
- 估算 `/tmp` 时分别预留解包、两份备份、内存文件系统、内核回读和额外空间。内存或临时空间短时不足时，间隔一秒再检查，最多采样三次。原生 `sysupgrade -T`、分区检查、写入前内存检查与 NAND 回读流程均未更改。
- 清理操作与下载、校验、升级共用互斥锁。删除已下载固件时还需匹配缓存摘要，旧页面的无摘要请求不能删除新文件。定时任务仍要求校时、计划有效且未提交过该版本。

验证覆盖 1 KiB 边界、配置增长、短时内存波动、下载残留、重试、重复点击与定时任务取消。使用隔离的 ARM64 环境、临时配置和固件内置 Mihomo，对比原生备份流和实际压缩包大小。在五个旧版客户端上执行签名和真实 `sysupgrade -T` 检查，模拟 MTD/UBI 并拦截最终写入。对比 2026123002，整个 FIT、内核模块、NPU、配置和原生升级程序一致。未在光猫上实际执行本次整包 OTA。

### 可选的旧版客户端补丁

仅在旧客户端因空间检查无法完成升级时使用。补丁只替换上述三个文件，不改变版本、配置或定时计划，无需重启。已安装 2026123003 的设备无需打补丁。

1. 下载 2026123003 对应的 GitHub 源码包，在电脑上解压并进入源码目录，执行 `python3 scripts/package-ota-client.py g7615v2-ota-fix.sh`。
2. 将脚本传到设备的 `/tmp`，执行 `sha256sum /tmp/g7615v2-ota-fix.sh`。本版生成结果应为 `24fee47c14d23b3b9b0ffd510695e931124d00a59b36c29fa51527704fe918ec`。摘要不符时停止。
3. 关闭旧的 OTA 页面，确认无升级任务后，先执行 `sh /tmp/g7615v2-ota-fix.sh check`。通过后执行 `sh /tmp/g7615v2-ota-fix.sh install`。重新打开「GitHub OTA」检查更新。
4. 还在旧系统上时，可执行 `sh /tmp/g7615v2-ota-fix.sh rollback` 回退到原版客户端。补丁会拒绝不支持的版本、原文件不符或已有本地改动的设备。

## 2026123002 的管理界面

[构建脚本](scripts/prepare-optics.py)先逐个核对 [ZWRT 页面摘要](addons/optics/upstream.sha256)，再应用[页面补丁](addons/optics/views.patch)，写入 PON 和 FTTR 各自的面板、样式与图标。构建时保留 JS 压缩，仅对这两个包关闭旧版 CSS 压缩，保留窄屏布局所需的容器查询。

与 2026123001 比对，SquashFS 只变更 15 个网页资源（包含两份菜单）、构建号和 APK 数据库元数据。配置、升级脚本、NPU 微码、全部内核模块和整个 FIT 均相同。PON 与 FTTR 的服务、注册和光路参数未变。

使用镜像中的页面、实际 LuCI 资源和模拟设备数据，在 Chrome 下按 320 至 1096 像素的六种宽度检查六个页面，另测深色主题、光口关闭、失光和设置保存。用 2026122902、2026122903、2026122904、2026123001 的 ARM64 客户端执行手动和定时升级预检，保留真实验签和 `sysupgrade -T`，模拟闪存并拦截最终写入。本次未在光猫上刷写整包。

## 2026123001 的两组驱动更新

本版保留 04 的底本。从 [ZWRT 的 32 个新增提交](https://github.com/fxfall/ZWRT/compare/357a899b0bf523a15bd54599cfa7c78432c957d7...0202a35d5051ee2ded629551ddfcebefeb9e7df8)中只移植以下两组改动，文件摘要及最终提交记录在 [sources.env](config/sources.env)。

- [MT7916 故障恢复](https://github.com/fxfall/ZWRT/commit/7ef1002d0aa3b94208b4820114bea2978be9160d)使用 [mt76 补丁 310](variants/plan-b-7.4/310-mt7915-restart-at-once-after-a-failed-L1-recovery.patch)，包版本为 r11。每个 L1 状态单独使用 5 秒超时。处理固件异常中断、WOE 请求无应答以及恢复期间的终端接入和密钥安装。没有引入其他芯片的 MT7996 或 MT7990 补丁。
- ZX279133 采用 [#709 同端口刷新](https://github.com/fxfall/ZWRT/commit/85e391a2ad58a5606dbf02f8a461d63b775d0e55)、[端口与 VLAN 过滤](https://github.com/fxfall/ZWRT/commit/3caef0f325e502d9d530505eee3a50ddaa6ac584)和[旧域缓存回收](https://github.com/fxfall/ZWRT/commit/679a5fce3abcf8a2f60c736f9e578c197b5f5874)。[741 增量文件](variants/plan-b-7.4/741-fdb-refresh.diff)以零模糊匹配方式应用，生成的 741 补丁与上游对应文件完全一致。其余 426 个内核补丁、微码、设备树、内核配置和模块导出表均与 04 相同。

更新的 NPU 和无线驱动以模块形式装入 SquashFS。独立编译后复核内核的配置、符号表和机器码差异，确认差异限于构建标识和内置 CPIO 时间戳。最终 FIT 使用此前通过实机启动验证的内核，按下表比对解压后的 Image 和设备树。两者与 04 逐字节相同。

[驱动回归测试](variants/plan-b-7.4/verify-datapath.py)从哈希锁定的源码中提取 FDB 事件、端口解析和无线恢复逻辑，用模拟的交换芯片、桥端口、时钟与 MCU 运行。覆盖 1,000 次同口老化和重学、跨域移动、断链、WOE、ZX201 端口映射和各阶段超时。详见[测试记录](buildinfo/datapath-checks.txt)。

在 ARM64 环境中使用原版 02、03、04 客户端进行签名和升级预检，MTD、UBI 及最终提交为模拟操作。尚未实机刷写本次整包。以上测试不能证明实际网速提升或 G1612 注册问题已解决。

## 04 的启动修复与验证

Linux 7.4 将 [XPCS 平台驱动拆分](https://github.com/torvalds/linux/commit/b9e7cb89aac8c073f29d897dbf5bda078237ca5e)。03 编入了 XPCS 核心，却遗漏了注册平台设备所需的驱动。04 在 7.4 配置中加入 `CONFIG_PCS_XPCS_PLATFORM=y`，保留原设备树、分区、无线驱动、升级公钥与配置保留流程。

[板级构建脚本](variants/plan-b-7.4/prepare.py)让 Linux 目标使用 Kbuild 默认的优化设置和显式配置的内核参数，将用户态的 `-fno-caller-saves` 排除在内核的 `KCFLAGS` 之外。外部无线模块、用户态软件的编译选项保持原样。编译主机、时间戳和工具链不同也可能影响摘要。

04 独立重编的内核与实机修复件有 52 字节差异，全部位于两个 GNU 构建标识和内置 CPIO 的三个时间戳。两者的内核配置、模块符号表和 System.map 完全相同。正式包从实机验证时保留的 vmlinux 重新导出 Image，与当时启动的 Image 比对通过后，使用 OpenWrt 原生工具生成 FIT、升级包及校验清单。

在一台装有 03 的故障设备上，仅替换内核并正常重启后，`dwxpcs-0` 出现，LAN2 和管理界面恢复，未再出现约一分钟一次的重启。引发硬件复位的完整路径仍未确定。04 从最终 FIT 提取的两项内容与这次实机启动使用的文件完全一致。

| 内容 | SHA-256 |
| --- | --- |
| 解压后的 ARM64 Image | `c5e8a7c425c7cd6d249f27dcf3594514d9d4efff436258eea19c20c57a8881f7` |
| G7615V2 设备树 | `021276ff250ac52d0aaa1833de84055ee0265ebf11a78eef6877779eed9bfb45` |

[镜像检查](scripts/fit_image.py)直接检查解压后的驱动标记。已用原版 03 的内存镜像和升级镜像验证两者都能被拦截，02 通过。完整 04 升级包已分别使用 02 和 03 原始 ARM64 客户端完成手动与定时路径的签名、镜像检查和 `sysupgrade -T`。测试环境模拟 MTD 和 UBI，拦截实际写入和重启。整包 OTA、冷启动、外网及光回传有待实机验证。

## Linux 7.4 与无线

[准备脚本](variants/plan-b-7.4/prepare.py)核对 OpenONU 源码归档摘要和提交号，从中选取 338 个通用补丁及 89 个平台补丁。Linux 7.4 已包含 `MTD_VIRT_CONCAT`，故排除重复的 497，保留中兴 OF 拼接驱动。刷新 103、264、319 的上下文。最终使用的补丁见[摘要列表](buildinfo/linux-patches.sha256)。

沿用 02 的 ZWRT 补丁 428、737，更新 741，适配 `br_fdb_dst_port()`，内核准备阶段会检查 [12 个驱动文件](variants/plan-b-7.4/driver-sha256sums)。沿用 backports 6.18.67 r2 和 MT7916 固件，mt76 be5ce791 随恢复补丁更新至 r11。无线保留[多播地址计数接口](variants/plan-b-7.4/mac80211-74.patch)和 [WED WCID 参数](variants/plan-b-7.4/mt76-74.patch)。保留 WOE 重排序、软件回退与恢复、动态 A-MSDU（8、2、关闭）、按终端限制发送令牌、轻量 WMM 和省电终端限速。

[离线测试](variants/plan-b-7.4/verify-radio.py)覆盖重排序窗口与超时、聚合状态转换及 1、2、4、12 个模拟终端的调度。已检查 123 个模块的强符号依赖和无线模块引用的 57 个 NPU 接口，详见[构建检查记录](buildinfo/wireless-checks.txt)。这些检查无法测量真实吞吐、漫游和光回传稳定性。

## FTTR 与网络

沿用 [ZWRT 的 XPCS 补丁](https://github.com/fxfall/ZWRT/commit/357a899b0bf523a15bd54599cfa7c78432c957d7)，10GBASE-R 支持列表新增 10GBASE-CR 和 10GBASE-T。该提交还调整 ZX279132 的 XMAC1 逻辑。G7615V2 使用 ZX279133，未移植 G100 的板级配置，也未改变 2.5G 电口的速率。

本版采用 [ZWRT #663](https://github.com/fxfall/ZWRT/pull/663) 引入的接收参数，`zte-fttrd` 更新至 1.0.0-r38。接收模式为 `auto` 时，根据[板型](https://github.com/fxfall/ZWRT/blob/357a899b0bf523a15bd54599cfa7c78432c957d7/package/zte/zte-fttrd/src/zte_fttrd.c#L292-L296)和[接收器类型与芯片 ID](https://github.com/fxfall/ZWRT/blob/357a899b0bf523a15bd54599cfa7c78432c957d7/package/zte/zte-fttrd/src/zx201_olt.c#L380-L400)选择参数。设备树首项为 `zte,g7615v2`、原生 1.244G 且 mini-OLT 芯片 ID 为 `0xffffffff` 时，新设置名为 `g7615v2`。手动选择 `stock` 会使用另一套参数。FTTR 默认仍关闭。升级时保留已有设置。

保留 G7615V2 单板配置、PON 工具、FTTR 接收策略和原有 NAND 布局。G1612 光回传需在实机上验证。

## 首页测速

构建脚本从锁定版本的 QuickStart 模板生成页面副本，加入[首页测速窗口](addons/quickstart/wan-speedtest.htm)。[LuCI 控制器](addons/g7615v2-openclash/files/usr/lib/lua/luci/controller/g7615speed.lua)仅允许管理员通过带会话令牌的 POST 启动、查看和停止测速。设备名来自 netifd 的 `network.interface.wan`。页面不能提交测速地址或网口。

[测速程序](addons/g7615v2-openclash/src/wan-speed.c)由目标工具链编译，复用固件的 libcurl。程序使用[国内测速节点清单](https://github.com/spiritLHLS/speedtest.cn-CN-ID/blob/main/CN.csv)中的固定 IPv4 HTTP 节点。优先绑定 WAN 接口，拒绝重定向、回环和局域网目标。没有可用的直连节点且 DNS 返回 [Mihomo 默认虚拟地址段](https://wiki.metacubex.one/config/dns/)时，按系统分流规则重试同一组节点中解析到该地址段的节点。页面标明「系统分流」。不会修改代理规则或切换线路。

连接预热后取三次 HTTP 首字节延迟的中位数。下载只统计长度和类型符合预期的完整数据块，上传只统计节点已确认字节数的本地生成数据。四个连接共用同一计时窗口，结果单位为十进制 Mbps。单次下载窗口 6 秒、上传窗口 5 秒，测试数据上限分别为 768 MiB 和 256 MiB，另有协议开销。两次启动至少间隔 15 秒。仅在运行目录保存最新任务状态，未添加守护进程、开机任务或防火墙规则。

## 本版升级检查

### 定时更新

[定时设置](addons/g7615v2-openclash/files/etc/config/g7615ota)默认关闭，旧配置缺少 `timer` 段时也保持关闭。启用后，[启动脚本](addons/g7615v2-openclash/files/etc/init.d/g7615ota)通过 procd 运行独立的 BusyBox crond 实例。临时任务文件写在 `/var/run/g7615ota-cron/root`，不修改系统 crontab。页面只允许保存开关、每天或星期几、小时和分钟，不能直接调用无人值守升级命令。

[定时检查](addons/g7615v2-openclash/files/usr/libexec/g7615v2/ota-schedule)要求本次开机已完成 NTP 校时，且路由器本地星期和分钟符合计划。只有签名有效、匹配设备和仓库、构建号更高的版本才会进入下载。定时和手动路径共用更新锁、SHA-256 校验、`sysupgrade -T` 和备份空间检查。下载期间关闭开关或改动计划、时间倒退或等待超过 10 分钟都会取消本次自动提交。

通过检查后记录本次提交的构建号，按默认保留配置方式调用 `sysupgrade`。如果重启后仍是旧版，不会重复自动提交相同版本。需排查原因并手动处理。更换仓库或签名公钥会关闭现有计划。自动升级会重启设备，建议单独保存重要配置的离线备份。

### 手动更新

用户点击「下载并校验」后，后台任务持有同一把更新锁，下载、校验并执行 `sysupgrade -T`。[LuCI 控制器](addons/g7615v2-openclash/files/usr/lib/lua/luci/controller/g7615ota.lua)只读本机临时文件大小和任务状态。[页面](addons/g7615v2-openclash/files/usr/lib/lua/luci/view/g7615ota.htm)按签名清单中的大小计算百分比，用最近的传输速度估算剩余时间。关闭浏览器不影响已启动的下载。设备重启会清除临时文件。

手动下载只进行校验和预检。确认时仍需重新验签、核对镜像和设备，并检查可用空间。网页不支持后台下载时仍可使用原先的同步流程。

[OTA 客户端](addons/g7615v2-openclash/files/bin/ota)下载时只计算一份固件所占的内存，同时给正在运行的服务保留 64 MiB 余量。确认时在设备内用 `sysupgrade -b -` 统计压缩备份字节数，计算解包、两份备份和内存文件系统需要的空间。备份内容不经过网页。统计耗时取决于当前配置的大小。

只有在原生升级程序会先结束服务再切换到内存系统时，才会把一个 OpenClash 核心的部分独占匿名内存计入后续阶段。下载、校验和创建备份时不依赖这部分内存。[NAND 升级程序](overlay-sysupgrade/target/linux/zte/base-files/lib/upgrade/platform.sh)仍在写入前按当时的真实可用内存检查。没有修改分区布局和写入顺序。

## 构建

QuickStart 使用 [feeds.conf](config/feeds.conf) 指定的前后端配方，由构建系统下载并核对 0.19.4 归档。旧版 0.18.1 目录仅用于复现历史版本。

在区分大小写的 Linux 文件系统上使用普通用户，准备 OpenWrt 编译依赖、Git、curl、Python 3.10 或更新版本及 squashfs-tools。无线检查还使用 GNU binutils、kmod、支持 ASan 和 UBSan 的 C 编译器。本次使用 ARM64 Linux。

本标签已包含 `.plan-b-project` 和 7.4 构建配置，无需再次执行 `stage.py`。从完整源码目录开始，使用新的 `work/tree-sysupgrade` 目录。

~~~sh
set -eu
umask 022
. ./config/sources.env
mkdir -p work
export OPENONU_ARCHIVE="$PWD/work/openonu-r22.tar.gz"
curl --fail --location --proto '=https' --proto-redir '=https' \
  "https://codeload.github.com/OpenONU/OpenONU/tar.gz/$OPENONU_COMMIT" \
  --output "$OPENONU_ARCHIVE"
echo "$OPENONU_ARCHIVE_SHA256  $OPENONU_ARCHIVE" | sha256sum -c -
git clone --depth=1 --branch istoreos-25.12 "$ISTOREOS_URL" work/istoreos
git -C work/istoreos fetch --depth=1 origin "$ISTOREOS_COMMIT"
git -C work/istoreos checkout --detach "$ISTOREOS_COMMIT"
git init work/zwrt
git -C work/zwrt remote add origin "$ZWRT_URL"
git -C work/zwrt fetch --depth=1 origin "$ZWRT_COMMIT"
git -C work/zwrt checkout --detach "$ZWRT_COMMIT"
bash scripts/prepare-tree.sh work/istoreos work/zwrt work/tree-sysupgrade sysupgrade
G7615_OPENCLASH=1 bash scripts/configure-tree.sh work/tree-sysupgrade
mkdir -p work/tree-sysupgrade/dl
python3 -B variants/ucode-r6/apply.py work/tree-sysupgrade
G7615_OFFLINE_FEEDS=1 G7615_OPENCLASH=1 bash scripts/configure-tree.sh work/tree-sysupgrade
(cd work/tree-sysupgrade && bash ../../variants/fttr-g1612/install.sh)
(cd work/tree-sysupgrade/package/zte && sha256sum -c ../../../../buildinfo/fttr-packages.sha256)
bash scripts/build.sh work/tree-sysupgrade 2
(cd work/tree-sysupgrade && sha256sum -c ../../buildinfo/linux-patches.sha256)
python3 -B variants/plan-b-7.4/verify-radio.py work/tree-sysupgrade
k=work/tree-sysupgrade/build_dir/target-aarch64_cortex-a53_musl/linux-zte_zx279133
python3 -B variants/plan-b-7.4/verify-datapath.py "$k/linux-7.4" "$k/mt76-2026.09.01~be5ce791"
~~~

输出目录为 `work/tree-sysupgrade/bin/targets/zte/zx279133/`。构建过程会从上游获取[锁定的软件包和组件](config/openclash.env)。实际软件包来源及摘要见上表。本次发布在隔离的构建树中编译更新包并复用 3101 的 FIT。按上述步骤独立编译时，主机环境、时间戳和本地生成的签名材料可能使二进制摘要不同。

## 许可和第三方资料

本项目移植脚本按 [GPL-2.0-only](LICENSE) 提供。第三方软件与固件适用各自的许可和声明，详见[固件内随附的许可](addons/g7615v2-openclash/files/usr/share/doc/g7615v2/licenses/)及[补充声明](notices/)。包清单中的许可字段来自构建配方。

内核使用 ZWRT 提供的 [ZX279133 NPU 微码](https://github.com/fxfall/ZWRT/blob/357a899b0bf523a15bd54599cfa7c78432c957d7/package/firmware/zte/flies/zx279133-npu.bin)，SHA-256 为 `056da8ecb66d8aa13248eb974a87b81ad97d96507fc5c526edbe2b98cc992b40`。该微码来自中兴 SR1010 原厂固件，版权归中兴通讯所有。本项目与 ZWRT 的开源许可均不涵盖该微码。本项目不授予第三方再分发或商业使用许可。详见[上游声明](https://github.com/fxfall/ZWRT/blob/357a899b0bf523a15bd54599cfa7c78432c957d7/package/firmware/zte/README.md)和[固件内说明](addons/g7615v2-openclash/files/usr/share/doc/g7615v2/licenses/ZX279133-NPU-NOTICE)。
