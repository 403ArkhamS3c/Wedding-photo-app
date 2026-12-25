@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0windows\nikahku.ps1" -Action start
set "CODE=%ERRORLEVEL%"
echo.
echo Tekan tombol apa saja untuk menutup jendela ini.
pause >nul
exit /b %CODE%
