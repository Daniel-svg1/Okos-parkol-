@echo off
setlocal
cd /d "%~dp0"
set "PARKING_LOCAL_DEMO=1"
set "parking_url=http://127.0.0.1:5000"

if exist ".venv\Scripts\python.exe" goto check_flask

where py >nul 2>nul
if errorlevel 1 goto use_python
py -3 -m venv .venv
if errorlevel 1 goto failed
goto check_flask

:use_python
python -m venv .venv
if errorlevel 1 goto failed

:check_flask
".venv\Scripts\python.exe" -c "import flask, supabase, dotenv, tzdata" >nul 2>nul
if not errorlevel 1 goto run
".venv\Scripts\python.exe" -m pip --version >nul 2>nul
if errorlevel 1 (
    echo Python-csomagkezelo helyreallitasa...
    ".venv\Scripts\python.exe" -m ensurepip --upgrade
    if errorlevel 1 goto failed
)
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 goto failed

:run
echo.
echo Smart Parking inditasa es varakozas a szerverre...
echo Leallitas: Ctrl+C vagy az ablak bezarasa.
echo.

start /b "" ".venv\Scripts\python.exe" app.py
set /a parking_wait_count=0

:wait_server
".venv\Scripts\python.exe" -c "import time; time.sleep(1)"
curl -s "%parking_url%" >nul 2>nul
if not errorlevel 1 goto open_browser
set /a parking_wait_count+=1
if %parking_wait_count% geq 30 goto failed
goto wait_server

:open_browser
start "" "%parking_url%"

pause >nul
exit /b 0

:failed
echo.
echo Nem sikerult elinditani az oldalt. A hiba fent olvashato.
echo Az elso inditashoz Python 3.11 vagy ujabb es internet szukseges.
pause
exit /b 1
