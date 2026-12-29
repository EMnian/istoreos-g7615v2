# G7615V2 构建与来源

本次构建号为 `2026122902`，目标为 `zte/zx279133` 下的 `zte_g7615v2`。本仓库包含移植配置、构建脚本、设备升级检查、网页终端和 OTA 代码。每个版本的源码可在对应 Release 下的 GitHub 源码归档中下载。

## 锁定的源代码

| 组件 | 版本及来源 |
| --- | --- |
| iStoreOS | [1face012db](https://github.com/istoreos/istoreos/tree/1face012db45c60465ee7c038e192989dcc06d05) |
| ZWRT | [357a899b0b](https://github.com/fxfall/ZWRT/tree/357a899b0bf523a15bd54599cfa7c78432c957d7) |
| Linux | [7.3.10](https://cdn.kernel.org/pub/linux/kernel/v7.x/linux-7.3.10.tar.xz) 及上述两棵源码树中的补丁 |
| 软件包与 feeds | [锁定的 feeds](config/feeds.conf)、[构建配置](buildinfo/config.buildinfo)、[镜像包清单](buildinfo/firmware.manifest)及[对应配方、下载文件与校验值](buildinfo/package-inventory.tsv) |
| OpenClash | [v0.48.002](https://github.com/vernesong/OpenClash/tree/e553e82e01c697aefbe1555261a503f425e00ccd) |
| Mihomo | [v1.19.36 对应源码](https://github.com/MetaCubeX/mihomo/tree/d3dadabf36a8bc9b957f3b023e2b41d47cc17cd0)及[上游 Release](https://github.com/MetaCubeX/mihomo/releases/tag/v1.19.36) |
| QuickStart | [v0.18.0 对应源码](https://github.com/istoreos/quickstart/tree/96006d9c3930715ebae56ac8fdb0c1fc97370a6b) |
| 网页终端 | [ttyd 1.7.7](https://github.com/tsl0922/ttyd/tree/1.7.7) 和[本项目修改](addons/ttyd/) |

## FTTR 与网络

本次同步 [ZWRT 的 XPCS 补丁](https://github.com/fxfall/ZWRT/commit/357a899b0bf523a15bd54599cfa7c78432c957d7)，10GBASE-R 支持列表新增 10GBASE-CR 和 10GBASE-T。该提交还调整 ZX279132 的 XMAC1 逻辑。G7615V2 使用 ZX279133，未移植 G100 的板级配置，也未改变 2.5G 电口的速率。

本版采用 [ZWRT #663](https://github.com/fxfall/ZWRT/pull/663) 引入的 `zte-fttrd 1.0.0-r36`。接收模式为 `auto` 时，根据[板型](https://github.com/fxfall/ZWRT/blob/357a899b0bf523a15bd54599cfa7c78432c957d7/package/zte/zte-fttrd/src/zte_fttrd.c#L292-L296)和[接收器类型与芯片 ID](https://github.com/fxfall/ZWRT/blob/357a899b0bf523a15bd54599cfa7c78432c957d7/package/zte/zte-fttrd/src/zx201_olt.c#L380-L400)选择参数。设备树首项为 `zte,g7615v2`、原生 1.244G 且 mini-OLT 芯片 ID 为 `0xffffffff` 时，新设置名为 `g7615v2`。手动选择 `stock` 会使用另一套参数。FTTR 默认仍关闭。升级时保留已有设置。

移植范围还包括 [ZX279133 的 PCIe 复位与链路训练补丁](https://github.com/fxfall/ZWRT/blob/357a899b0bf523a15bd54599cfa7c78432c957d7/target/linux/zte/patches-7.3/242-pci-zx279133-pcie.patch)、mt76 r10 和 PON 工具更新。无线硬件继续使用 MT7916。没有引入其他机型的分区、启动或安装脚本。

## 首页测速

构建脚本从锁定版本的 QuickStart 模板生成一份页面副本，加入[测速按钮处理代码](addons/quickstart/ustc-speedtest.htm)。只在点击网络流量卡片的测速按钮时打开[中科大测速站](https://test.ustc.edu.cn/)。不预加载外站，不传递管理页来源地址，其他应用入口保持原样。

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

在区分大小写的 Linux 文件系统上使用普通用户。准备 OpenWrt 编译依赖、Git、Python 3 和 squashfs-tools。从本版本的源码目录执行以下命令。

~~~sh
set -eu
umask 022
. ./config/sources.env
mkdir -p work
git clone --depth=1 --branch istoreos-25.12 "$ISTOREOS_URL" work/istoreos
git -C work/istoreos fetch --depth=1 origin "$ISTOREOS_COMMIT"
git -C work/istoreos checkout --detach "$ISTOREOS_COMMIT"
git clone --depth=1 --branch next "$ZWRT_URL" work/zwrt
git -C work/zwrt fetch --depth=1 origin "$ZWRT_COMMIT"
git -C work/zwrt checkout --detach "$ZWRT_COMMIT"
bash scripts/prepare-tree.sh work/istoreos work/zwrt work/tree-sysupgrade sysupgrade
G7615_OPENCLASH=1 bash scripts/configure-tree.sh work/tree-sysupgrade
bash scripts/build.sh work/tree-sysupgrade 3
~~~

输出目录为 `work/tree-sysupgrade/bin/targets/zte/zx279133/`。构建过程会从上游获取[锁定的软件包和组件](config/openclash.env)。实际软件包来源及摘要见上表。同一源码重新构建时，主机环境和本地生成的签名材料可能使二进制摘要不同。

## 许可和第三方资料

本项目移植脚本按 [GPL-2.0-only](LICENSE) 提供。第三方软件与固件适用各自的许可和声明，详见[固件内随附的许可](addons/g7615v2-openclash/files/usr/share/doc/g7615v2/licenses/)及[补充声明](notices/)。包清单中的许可字段来自构建配方。

内核使用 ZWRT 提供的 [ZX279133 NPU 微码](https://github.com/fxfall/ZWRT/blob/357a899b0bf523a15bd54599cfa7c78432c957d7/package/firmware/zte/flies/zx279133-npu.bin)，SHA-256 为 `056da8ecb66d8aa13248eb974a87b81ad97d96507fc5c526edbe2b98cc992b40`。该微码来自中兴 SR1010 原厂固件，版权归中兴通讯所有。本项目与 ZWRT 的开源许可均不涵盖该微码。本项目不授予第三方再分发或商业使用许可。详见[上游声明](https://github.com/fxfall/ZWRT/blob/357a899b0bf523a15bd54599cfa7c78432c957d7/package/firmware/zte/README.md)和[固件内说明](addons/g7615v2-openclash/files/usr/share/doc/g7615v2/licenses/ZX279133-NPU-NOTICE)。
