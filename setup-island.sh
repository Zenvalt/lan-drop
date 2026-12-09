#!/usr/bin/env bash
# LAN//DROP island launcher for macOS / Linux.
# Usage: ./setup-island.sh [http://HOST:3000]
set -e

PORT="${PORT:-3000}"

if [ -n "$1" ]; then
  SERVER="$1"
else
  IP=""
  if command -v ipconfig >/dev/null 2>&1; then
    IP=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true)
  fi
  if [ -z "$IP" ] && command -v hostname >/dev/null 2>&1; then
    IP=$(hostname -I 2>/dev/null | awk '{print $1}' || true)
  fi
  SERVER="http://${IP:-localhost}:${PORT}"
fi

if command -v uuidgen >/dev/null 2>&1; then
  ID=$(uuidgen | tr '[:upper:]' '[:lower:]')
elif [ -r /proc/sys/kernel/random/uuid ]; then
  ID=$(cat /proc/sys/kernel/random/uuid)
else
  ID="island_$(date +%s)_$$"
fi

UNAME=$(uname)
if [ "$UNAME" = "Darwin" ]; then
  TYPE="MACBOOK"
  NAME="MACBOOK"
else
  TYPE="LINUX"
  NAME="LINUX"
fi

URL="${SERVER}/island.html?id=${ID}&name=${NAME}&type=${TYPE}&server=${SERVER}"

echo ""
echo "  LAN//DROP island"
echo "  Server: $SERVER"
echo "  Device: $NAME ($TYPE)"
echo "  Opening: $URL"
echo ""

if [ "$UNAME" = "Darwin" ]; then
  if [ -d "/Applications/Google Chrome.app" ]; then
    open -na "Google Chrome" --args --app="$URL" 2>/dev/null || open "$URL"
  else
    open "$URL"
  fi
else
  if command -v chromium >/dev/null 2>&1; then
    chromium --app="$URL" >/dev/null 2>&1 &
  elif command -v chromium-browser >/dev/null 2>&1; then
    chromium-browser --app="$URL" >/dev/null 2>&1 &
  elif command -v google-chrome >/dev/null 2>&1; then
    google-chrome --app="$URL" >/dev/null 2>&1 &
  else
    xdg-open "$URL" >/dev/null 2>&1 || echo "Open this URL manually: $URL"
  fi
fi

echo "Keep this window open. Drag a file onto a device to send it."
echo "Incoming files will appear here with ACCEPT / DECLINE."
