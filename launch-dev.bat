@echo off
chcp 65001 >nul
set "PATH=%~dp0.tools\node-v22.24.0-win-x64;%PATH%"
cd /d "%~dp0"
call npm.cmd start
