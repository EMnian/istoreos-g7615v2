# G7615V2 · iStoreOS

中兴 ZXHN G7615V2 的非官方 iStoreOS 更新通道，基于 [iStoreOS](https://github.com/istoreos/istoreos) 和 [ZWRT](https://github.com/fxfall/ZWRT)。本仓库供已安装兼容版本的设备手动检查更新。

**仅适用于 `zte_g7615v2`、16 MiB kernel 和 216 MiB UBI 布局。原厂系统、其他型号及其他分区布局不能直接使用本升级包。**

## 检查更新

1. 打开路由器管理页的「固件更新」或「系统 → GitHub OTA」，点击「检查更新」。
2. 如有适用的[正式 Release](https://github.com/EMnian/istoreos-g7615v2/releases)，核对版本，点击「下载并校验」。公开下载无需登录 GitHub。
3. 先把当前配置备份到电脑。设备预检通过后，再确认保留配置并升级。升级期间保持供电，重启后核对构建号。

若没有正式 Release 或缺少对应的签名清单，设备会停止更新。请勿强制刷写或用其他机型的文件替代。

## 验证发布来源

设备使用预置的 usign 公钥验证清单，随后按清单检查固件长度和 SHA-256。手动配置更新源时，请从可信渠道独立核对公钥指纹。

| 设置 | 值 |
| --- | --- |
| 仓库 | `EMnian/istoreos-g7615v2` |
| usign 公钥指纹 | `e25c02b4f57b12a3` |
| usign 公钥第二行 | `RWTiXAK09XsSo3tkJ0SfreFYESTgA2uDSDyjmt2g0OatPdKoWesigjIc` |

此页面不提供原厂首次安装包。请勿在公开讨论中上传配置备份、设备凭据、光口身份信息或个人订阅。
