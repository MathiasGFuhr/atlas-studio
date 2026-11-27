@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0launch-beta-pilot.ps1" %*
exit /b %ERRORLEVEL%
