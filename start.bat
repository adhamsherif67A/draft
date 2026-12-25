@echo off
setlocal
title Draft
cd /d "%~dp0"

set "PY="
py -3 -c "import sys" >nul 2>nul && set "PY=py -3"
if not defined PY python -c "import sys" >nul 2>nul && set "PY=python"

if defined PY goto :runpython

where node >nul 2>nul
if errorlevel 1 goto :nothing
echo   Python was not found on this PC. Starting Draft with Node instead...
echo.
node server.js
echo.
echo   Draft has stopped. Double-click this file again to start it.
echo.
pause
exit /b

:runpython
echo   Starting Draft...
%PY% server.py
echo.
echo   Draft has stopped. Double-click this file again to start it.
echo.
pause
exit /b

:nothing
echo.
echo   Draft needs Python 3 or Node.js to serve the app, and this PC has neither.
echo.
echo   Install Python 3 once, free, from the Microsoft Store:
echo       open the Store, search for "Python 3", click Get.
echo   Then double-click this file again. Nothing else is needed.
echo.
pause
exit /b
