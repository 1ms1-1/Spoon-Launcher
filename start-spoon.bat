@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
title Spoon Launcher

rem Keep every command line in this file plain ASCII and the line endings CRLF.
rem The colourful screen, the install/build checks and the server start live in scripts\launcher.mjs.

where node >nul 2>nul
if errorlevel 1 goto no_node

node "%~dp0scripts\launcher.mjs" %*
if errorlevel 1 goto failed
endlocal
exit /b 0

:failed
echo.
pause
endlocal
exit /b 1

:no_node
echo.
echo   [!] Node.js 24 이상이 필요해요.
echo       https://nodejs.org 에서 LTS 버전을 설치한 뒤 이 파일을 다시 실행해 주세요.
echo.
pause
endlocal
exit /b 1
