# G7615V2 · iStoreOS

中兴 ZXHN G7615V2 的非官方 iStoreOS 移植和手动 OTA 更新通道。

[下载最新版本](https://github.com/EMnian/istoreos-g7615v2/releases/latest) · [历史版本](https://github.com/EMnian/istoreos-g7615v2/releases) · [构建与源码](BUILD.md)

**仅适用于已装本项目兼容系统的 G7615V2。原厂新机不能直接刷入此包。** 设备必须采用 16 MiB `kernel` 与 216 MiB `ubi` 布局，升级程序需支持 `ubi-root-first-v1`。

## 2026122901

本版合入 [ZWRT #663](https://github.com/fxfall/ZWRT/pull/663)，将 `zte-fttrd` 从 r35 更新至 r36。针对 G7615V2 收到从光猫上行突发时出现大量 BIP 错误、OMCI 超时或反复掉线的情况，调整接收参数，增加时序漂移校正和持续误码恢复。同时更新 ZX279133 PCIe 驱动和 mt76 软件包。分区布局与 NAND 升级流程不变。

### FTTR 升级后检查

启用 FTTR 且接收设置为默认的 `auto` 时，匹配的 G7615V2 会自动使用专用参数。设备正常启动后，可以在「终端」执行以下只读命令。

~~~sh
ubus call zte.fttr status | jsonfilter -e '@.urx_native_profile'
~~~

输出 `g7615v2` 表示专用参数已生效。保留配置升级会保留原先手动指定的 `legacy` 或 `stock`。若切换了接收模式，按[上游说明](https://github.com/fxfall/ZWRT/blob/6f5733ed3619a3048ef33d7f9207d8cc422d3936/package/zte/zte-fttrd/files/zte_fttr.config#L31-L40)，等升级完成、确认设备正常启动后，再在现场断电重新上电。**升级写入期间切勿断电。**

G1612 的实机光回传仍待验证。建议在从猫下接电脑，确认能取得主机 LAN 的地址和网关、访问网络并持续保持连接。光猫显示在线只能说明注册状态。

### 保留的功能

- iStoreOS 25.12.7、Linux 7.3.10，基于 [iStoreOS](https://github.com/istoreos/istoreos/commit/1face012db45c60465ee7c038e192989dcc06d05) 和 [ZWRT](https://github.com/fxfall/ZWRT/commit/6f5733ed3619a3048ef33d7f9207d8cc422d3936)。
- 首页「网络流量 → 测速」在新标签页打开[中国科学技术大学测速站](https://test.ustc.edu.cn/)。
- 内置 OpenClash 0.48.002 和 Mihomo ARM64 v1.19.36。新装默认关闭代理，不含订阅。
- 网页终端仅在 LAN 上运行，使用 HTTPS 和现有管理员密码。设备单独生成证书，首次使用或证书变化时应核对指纹。
- OTA 预填本仓库地址，后台自动验签。确认时会检查保留配置所需的空间。若上次因空间不足中止，重新检查同一版本可复用校验通过的缓存。

## 升级

1. 将当前配置备份到电脑。打开「固件更新」或「系统 → GitHub OTA」，点「检查更新」。
2. 发现新版后点「下载并校验」。预检通过后，再确认保留配置并升级。下载页由当前系统提供，安装 06 或更新版本后，下次下载时即可看到进度条。
3. 升级期间保持供电。重新登录后可在终端执行 `ota info` 确认版本。

若旧版没有更新入口，或使用旧检查时报告空间不足，可保持 OpenClash 运行，用电脑下载 [Release](https://github.com/EMnian/istoreos-g7615v2/releases/latest) 中的 `g7615v2-openclash.bin`，核对签名和 SHA-256 后通过「系统 → 备份与升级」上传。若有需要，先清除旧的 OTA 下载缓存。遇到机型或分区不匹配时请停止，不要强制刷写。

## 发布验证

更新源为 `https://github.com/EMnian/istoreos-g7615v2`。[usign 公钥](config/ota-release.pub)指纹为 `e25c02b4f57b12a3`。设备自动验证清单签名、仓库、机型、布局、版本、文件长度和 SHA-256。用户无需 GitHub Token 或发布私钥。

请勿在公开讨论中上传设备备份、密码、光口身份信息或个人订阅。
