@echo off
chcp 65001 >nul
cd /d "%~dp0"
setlocal EnableDelayedExpansion
title 华为云 MaaS API Key 一键设置
echo ============================================================
echo   澳门风味 AI  -  华为云 MaaS API Key 一键设置
echo ============================================================
echo.
echo 请先到华为云 MaaS 控制台领取免费模型、创建 API Key:
echo   国内站 https://console.huaweicloud.com/maas
echo   国际站 https://console-intl.huaweicloud.com/maas
echo.
echo 注意: Key 只在创建时显示一次, 拿到后粘贴到下面.
echo.
set "KEY="
set /p "KEY=请粘贴 API Key (sk- 开头): "
if not defined KEY goto :cancel
set "KEY=!KEY: =!"
set "MODEL="
set /p "MODEL=模型名 (回车=deepseek-v4.1-flash; 盘古填 openpangu-2.1-pro): "
if not defined MODEL set "MODEL=deepseek-v4.1-flash"
set "MODEL=!MODEL: =!"
set "EP="
set /p "EP=接口地址 (回车=国际站地址; 国内站直接回车后手动改文件第3行): "
if not defined EP set "EP=https://api-ap-southeast-1.modelarts-maas.com/openai/v1/chat/completions"
set "EP=!EP: =!"
>"maas_key.txt" echo(!KEY!
>>"maas_key.txt" echo(!MODEL!
>>"maas_key.txt" echo(!EP!
echo.
echo [OK] 已写入 maas_key.txt (共 3 行).
echo 接下来: 直接刷新网页即可生效, 不用重启服务.
echo.
pause
exit /b

:cancel
echo 已取消, 未写入任何文件.
pause
