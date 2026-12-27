@echo off
setlocal
cd /d "%~dp0"
echo Close tableread first. This checks for the missing tensor engine.
echo If missing, it may download the matching NVIDIA cuDNN package from PyPI.
pause
".venv\Scripts\python.exe" repair_cudnn.py
pause
