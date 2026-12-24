@echo off
chcp 65001 >nul
set "PATH=%~dp0.tools\node-v22.24.0-win-x64;%PATH%"
set "ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/"
set "ELECTRON_CUSTOM_DIR=35.7.5"
set "ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/"
cd /d "%~dp0"
call npm.cmd run build:win
pause
