#!/bin/bash
# 澳門風味 · 傳統美食食譜 AI — macOS 一鍵啟動
# 用法：在 Finder 雙擊本檔（或在終端機執行 ./start.command）
cd "$(dirname "$0")" || exit 1

echo "============================================"
echo "  澳門風味 · 傳統美食食譜 AI"
echo "============================================"

if ! command -v python3 >/dev/null 2>&1; then
  echo "找不到 python3。請先安裝 Python 3：https://www.python.org/downloads/"
  read -n 1 -s -r -p "按任意鍵結束…"
  exit 1
fi

# 優先使用系統 Python；缺少依賴時建立專案內的 .venv（不改動系統環境）
if python3 -c "import flask, requests" >/dev/null 2>&1; then
  PY=python3
else
  echo "首次執行：建立虛擬環境並安裝依賴（Flask、requests）…"
  if [ ! -x ".venv/bin/python" ]; then
    python3 -m venv .venv || { echo "建立虛擬環境失敗。"; read -n 1 -s -r -p "按任意鍵結束…"; exit 1; }
  fi
  .venv/bin/python -m pip install --quiet --upgrade pip
  .venv/bin/python -m pip install --quiet -r requirements.txt || {
    echo "依賴安裝失敗，請檢查網絡後重試。"
    read -n 1 -s -r -p "按任意鍵結束…"
    exit 1
  }
  PY=.venv/bin/python
fi

echo "啟動中… 瀏覽器會自動打開 http://127.0.0.1:5000"
echo "停止服務：在本視窗按 Ctrl+C"
echo ""

# 稍等服務起來再開瀏覽器
( sleep 2; open "http://127.0.0.1:5000" ) &

"$PY" app.py
