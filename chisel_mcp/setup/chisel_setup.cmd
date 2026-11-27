@echo off
rem SPDX-License-Identifier: AGPL-3.0-or-later
rem Copyright (C) 2026 danny and Chisel contributors
rem Chisel: set up the local AI models (ComfyUI, FLUX.2 klein, TRELLIS).
rem Two ways: in WSL (everything, incl. TRELLIS) or directly on Windows (images only: ComfyUI + FLUX.2).
rem Double-click, or run with options, e.g.:  chisel_setup.cmd --check
rem   --windows   use the Windows way even when WSL is there
rem All options: chisel_setup.cmd --help
setlocal
set "HERE=%~dp0"
set "WIN="
for %%a in (%*) do (
  if /i "%%~a"=="--windows" set "WIN=1"
)
if defined WIN goto :windows

rem Windows 11 always ships a wsl.exe stub; "wsl --version" only works once WSL is really installed.
where wsl.exe >nul 2>nul
if errorlevel 1 goto :windows_auto
wsl.exe --version >nul 2>nul
if errorlevel 1 goto :windows_auto
wsl.exe -e true >nul 2>nul
if errorlevel 1 goto :windows_auto

for /f "usebackq delims=" %%p in (`wsl.exe -e wslpath -a "%HERE%chisel_setup.sh"`) do set "SH=%%p"
wsl.exe -e bash "%SH%" %*
set "CODE=%ERRORLEVEL%"
if "%~1"=="" pause
exit /b %CODE%

:windows_auto
if "%~1"=="" (
  echo Kein WSL mit Linux-Distribution gefunden: Einrichtung direkt unter Windows ^(nur Bilder^).
  echo Fuer TRELLIS ^(3D aus Bildern^) spaeter:  wsl --install  ^(Administrator, Neustart^).
  echo.
)
:windows
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%HERE%chisel_setup_windows.ps1" %*
set "CODE=%ERRORLEVEL%"
if "%~1"=="" pause
exit /b %CODE%
