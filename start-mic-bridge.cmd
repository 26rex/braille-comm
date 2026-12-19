@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ====================================================
echo   Microphone Bridge for WeChat DevTools
echo   Keep this window OPEN while testing in DevTools.
echo ====================================================
echo.
echo Starting microphone bridge...
echo.
node scripts/mic-bridge-win.mjs
echo.
echo Bridge stopped. Press any key to close.
pause >nul
