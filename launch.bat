@echo off
chcp 65001 >nul
cd /d "%~dp0"

rem 有些开发工具会把这两个变量带进来，桌面窗口需要干净的环境
set ELECTRON_RUN_AS_NODE=
set ARCA_PORT=

set ELECTRON=desktop\node_modules\electron\dist\electron.exe

if not exist "%ELECTRON%" goto noElectron
if not exist "shell\dist\index.html" goto build
goto run

:build
echo 第一次运行，先把界面打包一次……
call npm run build --prefix shell

:run
start "" "%ELECTRON%" "desktop"
exit /b 0

:noElectron
echo 还缺 Electron，先执行一次：cd desktop 然后 npm install
pause
exit /b 1
