#!/bin/sh
# 把 Bots mod 和「Herdr + Bots」布局装进 Herdr app。可以重复运行：升级就是再跑一次。
#
#   ./install.sh            安装（或升级）
#   ./install.sh --switch   装完切到「Herdr + Bots」布局
#
# 只往 Herdr app 的目录里加两样东西：mods/bots/ 和 layouts/bots.json。
# Herdr 自带的布局和 mod 一个都不改；聊天和任务数据在 <app 目录>/.bots/。
# 用 HERDR_APP_HOME 指定另一个 Herdr app 目录（默认 ~/.config/herdr-app）。
set -eu

here="$(cd "$(dirname "$0")" && pwd)"
app="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
switch=0
for arg in "$@"; do
  case "$arg" in
    --switch) switch=1 ;;
    -h|--help) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "不认识的参数：$arg" >&2; exit 2 ;;
  esac
done

if [ ! -f "$app/layouts/main.json" ]; then
  echo "没找到 Herdr app 的目录（$app/layouts/main.json 不存在）。先安装 Herdr app 并打开一次。" >&2
  exit 1
fi

node_bin="$(command -v node || true)"
if [ -z "$node_bin" ]; then
  echo "需要 Node.js 20 或更新的版本（没找到 node）。" >&2
  exit 1
fi
# 记下 node 的真实路径：版本管理器给的 PATH 入口可能是临时的，Herdr app 里也未必有同一个 PATH。
node_real="$("$node_bin" -e 'process.stdout.write(process.execPath)')"
node_major="$("$node_real" -p 'process.versions.node.split(".")[0]')"
if [ "$node_major" -lt 20 ]; then
  echo "需要 Node.js 20 或更新的版本（现在是 $("$node_real" -v)）。" >&2
  exit 1
fi

# 原地更新 mod 目录（不先删掉整个目录：正在运行的 Herdr 会在文件变化时重新加载它）。
mkdir -p "$app/mods/bots"
if command -v rsync >/dev/null 2>&1; then
  rsync -a --delete --exclude '.node' --exclude '.DS_Store' "$here/mods/bots/" "$app/mods/bots/"
else
  cp -R "$here/mods/bots/." "$app/mods/bots/"
fi
chmod +x "$app/mods/bots/engine/bin/hb"
printf '%s\n' "$node_real" > "$app/mods/bots/engine/.node"

"$node_real" "$here/scripts/build-layout.mjs" "$app" >/dev/null

echo "装好了："
echo "  mod    $app/mods/bots"
echo "  布局   $app/layouts/bots.json（Herdr + Bots）"
echo
HERDR_APP_HOME="$app" sh "$app/mods/bots/engine/bin/hb" doctor | sed 's/^/  /'
echo

if command -v herdr-app >/dev/null 2>&1; then
  if ! HERDR_APP_HOME="$app" herdr-app check "$app/mods/bots" >/dev/null 2>&1; then
    echo "注意：herdr-app check 没通过，运行下面这条看原因：" >&2
    echo "  herdr-app check \"$app/mods/bots\"" >&2
  fi
  if [ "$switch" = 1 ]; then
    if HERDR_APP_HOME="$app" herdr-app do layout.switch '{"name":"bots"}' >/dev/null 2>&1; then
      echo "已切到「Herdr + Bots」布局。换回原来的：命令面板里选 Switch layout，或运行"
      echo "  herdr-app do layout.switch '{\"name\":\"main\"}'"
    else
      echo "没能切换布局（Herdr app 没在运行？）。打开 Herdr 后在命令面板里选 Switch layout → Herdr + Bots。"
    fi
  else
    echo "在 Herdr 的命令面板里选 Switch layout → Herdr + Bots，或运行："
    echo "  herdr-app do layout.switch '{\"name\":\"bots\"}'"
  fi
else
  echo "打开 Herdr，在命令面板里选 Switch layout → Herdr + Bots。"
fi
