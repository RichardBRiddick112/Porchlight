@echo off
rem Installs Porchlight on a Windows computer, or updates it. This one file is enough: it gets everything else.
rem It never removes settings: they're in a Docker volume, which stays the same as long as the project name does.
setlocal EnableExtensions DisableDelayedExpansion
title Install Porchlight
set "SOURCE=https://github.com/RichardBRiddick112/Porchlight/archive/refs/heads/main.zip"
set "TARGET=%USERPROFILE%\Porchlight"
set "WORK=%TEMP%\porchlight-install-%RANDOM%%RANDOM%"
set "CURL=%SystemRoot%\System32\curl.exe"
set "TAR=%SystemRoot%\System32\tar.exe"
set "PROJECT="
set "OLD="
cd /d "%SystemRoot%"

echo.
echo  This installs Porchlight on this computer, or updates it if you already have it.
echo  Your settings are kept.
echo.

if not exist "%CURL%" goto old_windows
if not exist "%TAR%" goto old_windows
mkdir "%WORK%"
if not exist "%WORK%\" goto no_folder

rem ---- Docker ----
call :find_docker
if not errorlevel 1 goto have_docker

call :virtualization
if errorlevel 1 goto no_virtualization
echo  Porchlight runs in Docker Desktop, a free program for homes and small companies.
echo  It isn't on this computer yet.
echo.
choice /c YN /m " Download and install Docker Desktop now"
if errorlevel 2 goto no_docker

set "ARCH=amd64"
if /i "%PROCESSOR_ARCHITECTURE%"=="ARM64" set "ARCH=arm64"
echo.
echo  Downloading Docker Desktop. It's a big file, so this can take a while.
"%CURL%" -fL --retry 3 -o "%WORK%\DockerDesktopInstaller.exe" "https://desktop.docker.com/win/main/%ARCH%/Docker%%20Desktop%%20Installer.exe"
if errorlevel 1 goto no_docker_download
rem Only run it when it's really signed by Docker.
powershell -NoProfile -Command "$s = Get-AuthenticodeSignature -LiteralPath (Join-Path $env:WORK 'DockerDesktopInstaller.exe'); if ($s.Status -eq 'Valid' -and $s.SignerCertificate.Subject -match 'Docker Inc') { exit 0 } else { exit 1 }"
if errorlevel 1 goto no_docker_download

rem Docker Desktop needs WSL, a part of Windows. Without it, "wsl --version" gives an error.
set "RESTART="
wsl --version >nul 2>&1
if not errorlevel 1 goto install_docker
echo.
echo  Docker Desktop needs a part of Windows called WSL. Windows asks for permission to add it: choose Yes.
powershell -NoProfile -Command "try { $p = Start-Process wsl.exe -ArgumentList '--install','--no-distribution' -Verb RunAs -Wait -PassThru; exit $p.ExitCode } catch { exit 1 }"
if errorlevel 1 goto no_wsl
set "RESTART=1"

:install_docker
echo.
echo  Now follow the steps in Docker's own window. The choices it suggests are fine.
echo  Close that window when it says it's done.
start "" /wait "%WORK%\DockerDesktopInstaller.exe" install --user
if defined RESTART goto restart
call :find_docker
if errorlevel 1 goto restart

:have_docker
call :docker_ready
if not errorlevel 1 goto docker_runs
call :virtualization
if errorlevel 1 goto no_virtualization
echo  Starting Docker Desktop. This can take a few minutes.
echo  If it shows its terms, accept them. You can skip signing in.
echo.
if exist "%LOCALAPPDATA%\Programs\DockerDesktop\Docker Desktop.exe" start "" "%LOCALAPPDATA%\Programs\DockerDesktop\Docker Desktop.exe"
if exist "%ProgramFiles%\Docker\Docker\Docker Desktop.exe" start "" "%ProgramFiles%\Docker\Docker\Docker Desktop.exe"
set /a TRIES=0
:wait_docker
call :docker_ready
if not errorlevel 1 goto docker_runs
set /a TRIES+=1
if %TRIES% geq 72 goto docker_asleep
timeout /t 5 /nobreak >nul
goto wait_docker

:docker_runs
if /i not "%ENGINE%"=="linux" goto windows_containers

rem ---- A Porchlight that's already here ----
rem Docker names the settings after the project, which is normally the name of the folder. Keep using the same one.
docker container inspect porchlight >nul 2>&1
if errorlevel 1 goto no_container
docker container inspect -f "{{index .Config.Labels `com.docker.compose.project`}}" porchlight >"%WORK%\project.txt"
set /p PROJECT=<"%WORK%\project.txt"
docker container inspect -f "{{index .Config.Labels `com.docker.compose.project.working_dir`}}" porchlight >"%WORK%\old.txt"
set /p OLD=<"%WORK%\old.txt"
docker container inspect -f "{{index .Config.Labels `com.docker.compose.project.config_files`}}" porchlight >"%WORK%\files.txt"
if not defined PROJECT goto other_container
goto have_project

:no_container
rem It was stopped with "docker compose down", or never here. The settings, if any, are still in their volume.
docker volume ls -q --filter "label=com.docker.compose.volume=porchlight-data" >"%WORK%\volumes.txt"
if errorlevel 1 goto docker_asleep
set /a FOUND=0
for /f "usebackq delims=" %%v in ("%WORK%\volumes.txt") do set /a FOUND+=1
if %FOUND% gtr 1 goto several
if %FOUND% equ 0 set "PROJECT=porchlight"
if %FOUND% equ 0 goto have_project
set /p VOLUME=<"%WORK%\volumes.txt"
docker volume inspect -f "{{index .Labels `com.docker.compose.project`}}" "%VOLUME%" >"%WORK%\project.txt"
set /p PROJECT=<"%WORK%\project.txt"
if not defined PROJECT goto several

:have_project
if defined OLD if not exist "%OLD%\docker-compose.yml" set "OLD="
if defined OLD if /i "%OLD%"=="%TARGET%" set "OLD="
if exist "%TARGET%\.git" goto folder_in_use
if exist "%TARGET%\" if not exist "%TARGET%\docker-compose.yml" goto folder_in_use

rem ---- Download and build. Until this has worked, nothing that's already here changes. ----
echo.
echo  Downloading Porchlight.
echo.
"%CURL%" -fL --retry 3 -o "%WORK%\porchlight.zip" "%SOURCE%"
if errorlevel 1 goto no_download
mkdir "%WORK%\new"
"%TAR%" -xf "%WORK%\porchlight.zip" -C "%WORK%\new" --strip-components=1
if errorlevel 1 goto no_download
if not exist "%WORK%\new\docker-compose.yml" goto no_download
echo.
echo  Preparing Porchlight. The first time takes a few minutes.
echo.
docker compose -p "%PROJECT%" -f "%WORK%\new\docker-compose.yml" build
if errorlevel 1 goto no_build

rem ---- Put it in its folder, with what someone added themselves ----
set "KEEP=%TARGET%"
if defined OLD set "KEEP=%OLD%"
set "CHANGED="
if not exist "%KEEP%\docker-compose.yml" goto copy_new
fc /b "%KEEP%\docker-compose.yml" "%WORK%\new\docker-compose.yml" >nul 2>&1
if not errorlevel 1 goto copy_new
set "CHANGED=1"
copy /y "%KEEP%\docker-compose.yml" "%WORK%\docker-compose.old.yml" >nul

:copy_new
rem Windows reads this file while it runs, so never replace it when it was opened from that folder.
set "SKIP="
if /i "%~f0"=="%TARGET%\%~nx0" set SKIP=/xf "%~nx0"
robocopy "%WORK%\new" "%TARGET%" /e /r:2 /w:2 %SKIP% >nul
if errorlevel 8 goto no_folder
if defined CHANGED copy /y "%WORK%\docker-compose.old.yml" "%TARGET%\docker-compose.old.yml" >nul
if not defined OLD goto settings
rem Only files the new version doesn't have: integrations, infrared codes and Docker settings of your own.
robocopy "%OLD%\integrations" "%TARGET%\integrations" /e /xc /xn /xo /r:2 /w:2 >nul
if errorlevel 8 goto no_folder
robocopy "%OLD%\ir-codes" "%TARGET%\ir-codes" /e /xc /xn /xo /r:2 /w:2 >nul
if errorlevel 8 goto no_folder
if exist "%OLD%\.env" if not exist "%TARGET%\.env" copy "%OLD%\.env" "%TARGET%\.env" >nul
if exist "%OLD%\docker-compose.override.yml" if not exist "%TARGET%\docker-compose.override.yml" copy "%OLD%\docker-compose.override.yml" "%TARGET%\docker-compose.override.yml" >nul

:settings
rem So "Start Porchlight.bat" and every docker compose command in the folder find the same settings.
findstr /b /c:"COMPOSE_PROJECT_NAME=" "%TARGET%\.env" >nul 2>&1
if errorlevel 1 (
  echo.
  echo COMPOSE_PROJECT_NAME=%PROJECT%
) >>"%TARGET%\.env"
if not exist "%WORK%\files.txt" goto start_it
findstr /c:"docker-compose.zigbee.yml" "%WORK%\files.txt" >nul
if errorlevel 1 goto start_it
findstr /b /c:"COMPOSE_FILE=" "%TARGET%\.env" >nul 2>&1
if errorlevel 1 (
  echo COMPOSE_FILE=docker-compose.yml;docker-compose.zigbee.yml
) >>"%TARGET%\.env"

:start_it
rd /s /q "%WORK%" >nul 2>&1
echo.
echo  Porchlight is in this folder: %TARGET%
if defined OLD echo  Your older copy isn't used any more, so don't start it again: %OLD%
if defined CHANGED echo  Did you ever change docker-compose.yml yourself? Your old one is there as docker-compose.old.yml.
echo  To update later, open Settings, Update in Porchlight.
call "%TARGET%\Start Porchlight.bat"
exit /b

rem ---- Small helpers ----
:find_docker
where docker >nul 2>&1
if not errorlevel 1 exit /b 0
if exist "%LOCALAPPDATA%\Programs\DockerDesktop\resources\bin\docker.exe" set "PATH=%PATH%;%LOCALAPPDATA%\Programs\DockerDesktop\resources\bin"
if exist "%ProgramFiles%\Docker\Docker\resources\bin\docker.exe" set "PATH=%PATH%;%ProgramFiles%\Docker\Docker\resources\bin"
where docker >nul 2>&1
exit /b

:virtualization
rem Gives 1 only when Windows is sure that it's off. With a hypervisor running, Windows always reports the setting as off.
powershell -NoProfile -Command "try { $c = Get-CimInstance Win32_ComputerSystem -ErrorAction Stop; $p = @(Get-CimInstance Win32_Processor -ErrorAction Stop)[0]; if ($c.HypervisorPresent -eq $false -and $p.VirtualizationFirmwareEnabled -eq $false) { exit 1 } } catch { }; exit 0"
exit /b

:docker_ready
set "ENGINE="
docker version --format "{{.Server.Os}}" >"%WORK%\engine.txt" 2>nul
if errorlevel 1 exit /b 1
set /p ENGINE=<"%WORK%\engine.txt"
if not defined ENGINE exit /b 1
exit /b 0

rem ---- What to do when something doesn't work ----
:old_windows
echo  This version of Windows is too old for Docker Desktop. Update Windows, then open this file again.
goto stop
:no_virtualization
echo.
echo  A setting called virtualization is off on this computer, and Docker Desktop can't run without it.
echo  It's not in Windows itself, but in the computer's own settings (UEFI or BIOS):
echo.
echo  1. If Windows encrypts your drive, have your recovery key ready: https://aka.ms/myrecoverykey
echo  2. In Windows, open Settings, System, Recovery. Next to Advanced startup, choose Restart now.
echo  3. Choose Troubleshoot, Advanced options, UEFI Firmware Settings, Restart.
echo  4. Turn on "Intel Virtualization Technology", "VT-x" or "SVM Mode". It's often under Advanced or CPU.
echo  5. Save, let Windows start, then open this file again.
echo.
echo  Take a photo of these steps, because this window closes when the computer restarts.
goto stop
:no_docker
echo.
echo  Porchlight can't run without Docker Desktop. You can also install it yourself, then open this file again:
echo  https://www.docker.com/products/docker-desktop/
goto stop
:no_docker_download
echo.
echo  Docker Desktop couldn't be downloaded. Check your internet connection and open this file again,
echo  or get it yourself from https://www.docker.com/products/docker-desktop/
goto stop
:no_wsl
echo.
echo  Windows couldn't add WSL. Open this file again and choose Yes when Windows asks for permission.
echo  If that doesn't help, install the latest Windows updates first.
goto stop
:restart
echo.
echo  Almost there. Restart this computer, then open this file again to finish.
goto stop
:docker_asleep
echo.
echo  Docker Desktop isn't ready. Open it, wait until it says it is running, then open this file again.
echo  If Docker Desktop shows a message, do what it says first.
goto stop
:windows_containers
echo.
echo  Docker Desktop is set to Windows containers, and Porchlight needs Linux containers.
echo  Right-click the Docker icon next to the clock, choose "Switch to Linux containers", then open this file again.
goto stop
:other_container
echo.
echo  Docker already has something named "porchlight" that wasn't started from Porchlight's own folder.
echo  Rename or remove it in Docker Desktop, under Containers, then open this file again.
goto stop
:several
echo.
echo  Docker has settings of more than one Porchlight, so this file can't tell which ones are yours.
echo  Open "Start Porchlight.bat" in the folder you used before, then open this file again.
goto stop
:folder_in_use
echo.
echo  This folder is already used for something else: %TARGET%
echo  Rename that folder, then open this file again.
goto stop
:no_download
echo.
echo  Porchlight couldn't be downloaded. Check your internet connection, then open this file again.
echo  Nothing on this computer was changed.
goto stop
:no_build
echo.
echo  Porchlight couldn't be prepared. The lines above say why.
echo  Check your internet connection and free disk space, then open this file again.
echo  If you already had Porchlight, it still works as before.
goto stop
:no_folder
echo.
echo  Some files couldn't be saved. Check that this computer has free disk space, then open this file again.
goto stop

:stop
if exist "%WORK%\" rd /s /q "%WORK%" >nul 2>&1
echo.
pause
exit /b 1
