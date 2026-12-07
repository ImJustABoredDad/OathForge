@echo off
rem Compiles Oath Forge and packages the exe into build\Oath Forge-<version>_<date>_<time>\ next to this
rem file (a new folder every run, so every build is kept). To build somewhere else, pass the folder:
rem   Build.bat "D:\Some\Folder"
rem See scripts\package.mjs.
cd /d "%~dp0"

if not exist node_modules (
  echo Installing packages first...
  call npm install || goto :failed
)

node scripts\package.mjs %1 || goto :failed

echo.
echo Build finished.
echo.
pause
exit /b 0

:failed
echo.
echo The build failed (see above).
pause
exit /b 1
