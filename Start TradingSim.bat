@echo off
rem Windows: double-click to start TradingSim (opens in your browser).
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo TradingSim needs Node.js 22.13 or later.
  echo Download the LTS version from https://nodejs.org/ , install it, then double-click this file again.
  pause
  exit /b 1
)
node scripts\launch.mjs
if errorlevel 1 pause
