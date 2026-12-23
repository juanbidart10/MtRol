@powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Start-MTROL-Preview.ps1" %*
@if errorlevel 1 pause
