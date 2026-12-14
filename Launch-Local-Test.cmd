@echo off
setlocal
cd /d "%~dp0"
node "%~dp0tools\launch-local.cjs" %*
if errorlevel 1 (
  echo.
  echo Could not start the test. See the error above. Node.js 22+ and Steam are required.
  pause
)
