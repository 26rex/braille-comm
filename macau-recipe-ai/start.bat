@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================
echo   澳门风味 - 传统美食食谱 AI
echo ============================================
echo.
python -c "import flask, requests" 2>nul
if errorlevel 1 (
    echo 正在安装依赖...
    python -m pip install -r requirements.txt
)
echo.
echo 启动中... 打开浏览器访问 http://127.0.0.1:5000
echo 按 Ctrl+C 停止服务
echo.
python app.py
pause
