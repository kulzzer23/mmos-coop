@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Требуется Node.js 22 или новее: https://nodejs.org/
  pause
  exit /b 1
)
node "%~dp0tools\launch-release.cjs" %*
if errorlevel 1 pause
