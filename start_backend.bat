@echo off
echo ============================================================
echo   Data Center Traffic Load Balancer — Startup
echo ============================================================
echo.

cd /d "%~dp0"

echo [1/5] Installing Python dependencies...
pip install -r backend\requirements.txt --quiet
echo       Done.
echo.

echo [2/5] Starting Backend Node 8001...
start "Node-8001" cmd /k "python backend\node.py --port 8001"
timeout /t 1 /nobreak >nul

echo [3/5] Starting Backend Node 8002...
start "Node-8002" cmd /k "python backend\node.py --port 8002"
timeout /t 1 /nobreak >nul

echo [4/5] Starting Backend Node 8003...
start "Node-8003" cmd /k "python backend\node.py --port 8003"
timeout /t 2 /nobreak >nul

echo [5/5] Starting Load Balancer (port 8000)...
start "LoadBalancer" cmd /k "python backend\load_balancer.py"
timeout /t 3 /nobreak >nul

echo.
echo ============================================================
echo   All backend services started!
echo   Load Balancer : http://localhost:8000
echo   Node 1        : http://localhost:8001
echo   Node 2        : http://localhost:8002
echo   Node 3        : http://localhost:8003
echo ============================================================
echo.
echo Run 'start_dashboard.bat' to launch the frontend.
echo Run 'start_generator.bat' to start sending traffic.
echo.
pause
