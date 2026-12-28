#!/bin/sh
set -eu
umask 077
cd "$(dirname "$0")"
mode=${1:-start}
dc() { docker compose -f compose.yaml "$@"; }
tool() { dc run --rm --no-deps -T tools "$@"; }
manage() { tool deploy/manage.ts "$@"; }
start() { dc up -d --no-build --wait --wait-timeout 100 server; }

case "$mode" in
  start|builder|sqlite|postgres|backup|status) ;;
  stop) dc --profile postgres --profile builder stop; exit 0 ;;
  *) echo '用法  sh prism.sh [start|builder|postgres|sqlite|backup|status|stop]' >&2; exit 2 ;;
esac

if [ "$mode" = builder ]; then dc build server builder; else dc build server; fi
if [ "$mode" = builder ] || [ "$mode" = start ] || [ "$mode" = postgres ] || [ "$mode" = sqlite ]; then
  manage init
fi
engine=$(manage status)
case "$engine" in sqlite|postgres) ;; *) echo '无法确认当前数据库。' >&2; exit 1 ;; esac
if [ "$mode" = status ]; then
  echo "当前数据库为 $engine"
  dc --profile postgres --profile builder ps -a
  exit 0
fi
if [ "$engine" = postgres ] || [ "$mode" = postgres ]; then
  manage pg-init
  dc up -d --wait --wait-timeout 120 postgres
fi

resume() {
  trap - EXIT
  echo '操作中止，正在按原有数据库选择恢复服务。' >&2
  start || echo '服务未能恢复，请运行 status 检查状态。' >&2
  exit 1
}
backup=''
if [ "$mode" = builder ]; then dc run --rm --no-deps -T builder-init; fi
if [ "$mode" != start ] && [ "$mode" != builder ] && [ "$mode" != "$engine" ]; then
  trap resume EXIT
  dc stop server
  if [ "$mode" = backup ]; then
    backup=$(manage backup)
    case "$backup" in ''|*[!a-zA-Z0-9-]*) echo '未收到有效备份编号。' >&2; exit 1 ;; esac
  else
    tool migrate.ts "$mode"
    engine="$mode"
  fi
  trap - EXIT
fi
start
if [ "$engine" = sqlite ]; then dc --profile postgres stop postgres; fi
if [ "$mode" = builder ]; then dc up -d --no-build --wait --wait-timeout 100 builder; fi
site="$(dc exec -T server printenv PLATFORM_ORIGIN)"
echo "服务已就绪  $site  ($engine)"
if [ -n "$backup" ]; then
  echo "卷内备份  /data/backups/$backup"
  mkdir -p backups
  target="backups/$backup"
  temp="backups/.$backup"
  if [ -e "$target" ] || [ -L "$target" ]; then echo '备份路径已存在，未覆盖。' >&2; exit 1; fi
  mkdir -m 700 "$temp"
  for file in platform.sqlite platform.sqlite.key; do
    dc cp "server:/data/backups/$backup/$file" "$temp/$file"
    chmod 600 "$temp/$file"
  done
  mv "$temp" "$target"
  echo "本机备份已完成  $PWD/$target  请一并保护数据库和主密钥。"
fi
