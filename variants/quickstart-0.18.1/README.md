# QuickStart 0.18.1 构建输入

固定上游 [f8781d24a1be6735d28fcc2c010151ee6fe57b5a](https://github.com/istoreos/quickstart/tree/f8781d24a1be6735d28fcc2c010151ee6fe57b5a)。适用于本项目锁定的 LinkEase feeds 和 ARM64 固件。完整许可见[上游许可](../../notices/QuickStart-MIT)。

在源码仓库根目录执行。构建使用 Go 1.26.11、Node.js 26.13.1、npm 12.2.3 和 Python 3.10 或更新版本。

~~~sh
mkdir -p work
git init work/quickstart
git -C work/quickstart remote add origin https://github.com/istoreos/quickstart.git
git -C work/quickstart fetch --depth=1 origin f8781d24a1be6735d28fcc2c010151ee6fe57b5a
git -C work/quickstart checkout --detach FETCH_HEAD
qs="$PWD/work/quickstart"
( cd "$qs/backend" && CGO_ENABLED=0 GOOS=linux GOARCH=arm64 GOTOOLCHAIN=go1.26.11 \
    go build -trimpath -buildvcs=false -ldflags='-s -w' -o "$qs/quickstart.arm64" ./cmd/backend )
( cd "$qs/web" && npm ci && ./node_modules/.bin/vite build )
python3 variants/quickstart-0.18.1/generate.py \
  "$qs/quickstart.arm64" "$qs/web/dist/luci-static/quickstart" work/quickstart-inputs
~~~

生成器验证前端、后端和归档摘要，并产生可在指定 sysupgrade 构建树重复执行的 `apply.sh` 及输入。对照[构建说明](../../BUILD.md#构建)执行后续步骤。原有主页测速钩子仍由固件项目的配置脚本生成。
