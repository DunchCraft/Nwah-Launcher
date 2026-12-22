@echo off
title Nwah Launcher
cd /d "%~dp0"

where npm >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERROR] Node.js / npm is not installed. Download Node.js LTS from https://nodejs.org/
    pause
    exit /b 1
)

set ELECTRON_RUN_AS_NODE=
if not exist "node_modules\electron-log" (
    echo [Nwah Launcher] First-time setup: installing Electron dependencies...
    call npm ci || exit /b 1
)

echo [Nwah Launcher] Starting launcher...
call npm start
