@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Resume image generation - MC-0055 step3

set "PY=C:\Users\sunmi\.workbuddy\binaries\python\versions\3.13.12\python.exe"
if not exist "%PY%" set "PY=python"

echo ============================================================
echo   Resume from MC-0055 step3  (Key loaded from maas_key.txt)
echo ============================================================
echo.
"%PY%" generate_images.py --start 55:step3

echo.
echo Finished. Press any key to close.
pause >nul
