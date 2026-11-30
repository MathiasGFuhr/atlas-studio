@echo off
setlocal
rem Inicia silenciosamente via WSH (sem abrir janela de PowerShell ou CMD persistente).
rem Use --console ou -Wait apenas quando precisar de saída explícita no terminal.
echo %* | findstr /I /C:"-Wait" /C:"--console" >nul
if %ERRORLEVEL%==0 (
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0launch-beta-pilot.ps1" %*
  exit /b %ERRORLEVEL%
)
start "" /b wscript.exe //B //NoLogo "%~dp0launch-beta-pilot.vbs" %*
exit /b 0
