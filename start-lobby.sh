#!/usr/bin/env bash
# hin's poker — 一键启动：房间服务 + Cloudflare 隧道，打印开黑链接
# 用法：在项目根目录执行  ./start-lobby.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

PORT="${PORT:-8787}"
PAGE_BASE="${PAGE_BASE:-https://heyuxuan-git.github.io/hins-poker/}"

# --- 找 cloudflared ---
CF=""
for c in cloudflared "$HOME/.local/bin/cloudflared" /opt/homebrew/bin/cloudflared /usr/local/bin/cloudflared; do
  if command -v "$c" >/dev/null 2>&1; then CF="$(command -v "$c")"; break; fi
  if [ -x "$c" ]; then CF="$c"; break; fi
done
if [ -z "$CF" ]; then
  echo "未找到 cloudflared。请先安装："
  echo "  brew install cloudflared"
  echo "  或从 https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/ 下载"
  exit 1
fi

# --- 找 node ---
if ! command -v node >/dev/null 2>&1; then
  echo "未找到 node，请先安装 Node.js 18+"
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "==> npm install"
  npm install
fi

SERVER_LOG="$(mktemp -t hins-poker-server.XXXXXX)"
TUNNEL_LOG="$(mktemp -t hins-poker-tunnel.XXXXXX)"
SERVER_PID=""
TUNNEL_PID=""

cleanup() {
  echo ""
  echo "==> 正在停止服务…"
  [ -n "$TUNNEL_PID" ] && kill "$TUNNEL_PID" 2>/dev/null || true
  [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null || true
  wait 2>/dev/null || true
  echo "已停止。下次开黑再跑一次 ./start-lobby.sh"
}
trap cleanup EXIT INT TERM

echo "==> 启动房间服务 (:$PORT)…"
node server/index.js >"$SERVER_LOG" 2>&1 &
SERVER_PID=$!
sleep 0.6
if ! kill -0 "$SERVER_PID" 2>/dev/null; then
  echo "房间服务启动失败："
  cat "$SERVER_LOG"
  exit 1
fi
if curl -sf "http://127.0.0.1:${PORT}/health" >/dev/null 2>&1; then
  echo "    health OK"
else
  echo "    警告：health 暂未就绪，继续启动隧道…"
fi

echo "==> 启动 Cloudflare 隧道…"
"$CF" tunnel --url "http://127.0.0.1:${PORT}" >"$TUNNEL_LOG" 2>&1 &
TUNNEL_PID=$!

# 等待隧道 URL（最多 45s）
HOST=""
for _ in $(seq 1 45); do
  if ! kill -0 "$TUNNEL_PID" 2>/dev/null; then
    echo "隧道进程退出，日志："
    cat "$TUNNEL_LOG"
    exit 1
  fi
  HOST="$(grep -Eo 'https://[a-z0-9-]+\.trycloudflare\.com' "$TUNNEL_LOG" 2>/dev/null | head -1 || true)"
  if [ -n "$HOST" ]; then break; fi
  sleep 1
done

if [ -z "$HOST" ]; then
  echo "45 秒内未拿到隧道地址，日志："
  cat "$TUNNEL_LOG"
  exit 1
fi

WS_URL="wss://${HOST#https://}"
# 部分环境隧道需带路径时再扩展；Node 版默认根路径即可
GAME_URL="${PAGE_BASE}?ws=${WS_URL}"

echo ""
echo "════════════════════════════════════════"
echo "  开黑链接（发给朋友，也发自己一份）"
echo "────────────────────────────────────────"
echo "  ${GAME_URL}"
echo "────────────────────────────────────────"
echo "  隧道地址: ${HOST}"
echo "  房间服务: http://127.0.0.1:${PORT}"
echo ""
echo "  用法：打开链接 → 房间 → 创建 / 加入"
echo "  保持本窗口开着；关掉即停止服务"
echo "════════════════════════════════════════"
echo ""
echo "日志：服务 $SERVER_LOG"
echo "      隧道 $TUNNEL_LOG"
echo "按 Ctrl+C 退出…"

# 前台等待，按 Ctrl+C 清理
wait
