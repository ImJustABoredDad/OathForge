@echo off
rem Compiles Oath Forge and packages the exe into build\Oath Forge-<version>_<date>_<time>\
rem (a new folder every run, so every build is kept). See scripts\package.mjs.
cd /d "%~dp0"

if not exist node_modules (
  echo Installing packages first...
  call npm install || goto :failed
)

node scripts\package.mjs || goto :failed

echo.
echo Build finished. The build folder:
echo   %~dp0build
echo.
pause
exit /b 0

:failed
echo.
echo The build failed (see above).
pause
exit /b 1
