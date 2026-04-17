@echo off
echo ============================================================
echo   Starting Traffic Generator
echo ============================================================
echo.
echo Sending normal traffic (5 concurrent) for 15s
echo then spiking to 40 concurrent for 10s — repeating.
echo.
echo Press Ctrl+C to stop at any time.
echo.
cd /d "%~dp0"
python backend\traffic_generator.py
pause
