#!/bin/sh
# 把 Bots mod 和布局从 Herdr app 里拿掉。
#
#   ./uninstall.sh           卸载，保留聊天和任务数据（<app 目录>/.bots/）
#   ./uninstall.sh --purge   连数据一起删掉
#
# bot 的工作空间（默认 ~/herdr-bots）不会删：里面可能有它们留下的草稿。
#
# 会先关掉 bot 的终端、把布局切回 main。用 HERDR_APP_HOME 指定另一个 Herdr app 目录。
set -eu

app="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
purge=0
for arg in "$@"; do
  case "$arg" in
    --purge) purge=1 ;;
    -h|--help) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "不认识的参数：$arg" >&2; exit 2 ;;
  esac
done

workspace=""
if [ -x "$app/mods/bots/engine/bin/hb" ]; then
  workspace="$(HERDR_APP_HOME="$app" sh "$app/mods/bots/engine/bin/hb" workspace 2>/dev/null || true)"
  HERDR_APP_HOME="$app" sh "$app/mods/bots/engine/bin/hb" shutdown || true
fi
if command -v herdr-app >/dev/null 2>&1; then
  current="$(HERDR_APP_HOME="$app" herdr-app status 2>/dev/null | sed -n 's/.*"layout": *"\([^"]*\)".*/\1/p' | head -n 1)"
  if [ "$current" = "bots" ]; then
    HERDR_APP_HOME="$app" herdr-app do layout.switch '{"name":"main"}' >/dev/null 2>&1 || true
  fi
  # 关掉开着的 Bots 标签页和文件预览标签页（没有终端、叫 Bots 或「预览：…」的只能是它们），免得 Herdr 报“mod 不存在”。
  node_bin="$(cat "$app/mods/bots/engine/.node" 2>/dev/null || command -v node || true)"
  if [ -n "$node_bin" ] && [ -x "$node_bin" ]; then
    HERDR_APP_HOME="$app" herdr-app ls 2>/dev/null | "$node_bin" -e '
      let s = ""; process.stdin.on("data", (d) => { s += d; }).on("end", () => {
        try { for (const sp of JSON.parse(s).spaces) for (const t of sp.tabs) if ((t.name === "Bots" || String(t.name).startsWith("预览：")) && !t.terminals.length) console.log(t.id); } catch {}
      });' | while read -r tab; do
      HERDR_APP_HOME="$app" herdr-app do tab.close "{\"id\":\"$tab\"}" >/dev/null 2>&1 || true
    done
  fi
fi

rm -rf "$app/mods/bots" "$app/data/bots/preview"
rm -f "$app/layouts/bots.json" "$app/layouts/.state/bots.json"
echo "已卸载：mods/bots 和 layouts/bots.json 已从 $app 里删除。"

if [ "$purge" = 1 ]; then
  rm -rf "$app/.bots"
  echo "数据也删掉了（$app/.bots）。"
elif [ -d "$app/.bots" ]; then
  echo "聊天和任务数据还在 $app/.bots；不要了就运行 ./uninstall.sh --purge。"
fi
if [ -n "$workspace" ] && [ -d "$workspace" ]; then
  echo "bot 的工作空间还在 $workspace（里面可能有它们留下的草稿）；不要了自己删掉。"
fi
