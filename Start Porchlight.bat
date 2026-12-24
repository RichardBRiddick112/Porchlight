@echo off
title Porchlight
cd /d "%~dp0"
docker info >nul 2>&1
if errorlevel 1 (
  echo.
  echo  Docker Desktop is not running.
  echo  Start Docker Desktop, wait until it says it is running, then open this file again.
  echo  You can get it from https://www.docker.com/products/docker-desktop/
  echo.
  pause
  exit /b 1
)
echo.
echo  Starting Porchlight. The first time takes a few minutes.
echo.
docker compose up -d --build
if errorlevel 1 (
  echo.
  echo  Something went wrong. The lines above say what.
  echo.
  pause
  exit /b 1
)
echo.
echo  Porchlight is running.
echo.
echo  On this computer:         http://localhost:8300
for /f "usebackq delims=" %%a in (`powershell -NoProfile -Command "(Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1).IPv4Address.IPAddress"`) do echo  On phones on your Wi-Fi:  http://%%a:8300
echo.
start http://localhost:8300
pause
