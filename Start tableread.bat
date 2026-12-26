@echo off
setlocal
cd /d "%~dp0"
if exist ".venv\Scripts\python.exe" goto ready
echo Preparing a private Python environment...
py -3.12 -m venv .venv 2>nul || py -3.11 -m venv .venv 2>nul || python -m venv .venv
if errorlevel 1 (
 echo Install 64-bit Python 3.12 from python.org and enable Add Python to PATH.
 pause
 exit /b 1
)
:ready
if exist ".venv\installed" goto run
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -r requirements.txt
if errorlevel 1 goto problem
echo ok>.venv\installed
:run
".venv\Scripts\python.exe" -u app.py
if not errorlevel 1 exit /b 0
:problem
echo Setup or startup failed. Check the error above and the README.md.
pause
