@echo off
powershell.exe -NoProfile -NonInteractive -File "%~dp0Open-KCUA-Visit-Admin.ps1"
if errorlevel 1 pause
