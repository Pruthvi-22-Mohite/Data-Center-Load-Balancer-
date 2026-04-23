@echo off
echo ============================================================
echo   Data Center Traffic Load Balancer — Startup (v3)
echo   5 Nodes  |  3 Virtual Routers  |  Dijkstra Edition
echo ============================================================
echo.

cd /d "%~dp0"

echo [1/7] Installing Python dependencies...
pip install -r backend\requirements.txt --quiet
echo       Done.
echo.

echo [2/7] Starting Backend Node 8001 (V1 zone)...
start "Node-8001" cmd /k "python backend\node.py --port 8001"
timeout /t 1 /nobreak >nul

echo [3/7] Starting Backend Node 8002 (V1 zone)...
start "Node-8002" cmd /k "python backend\node.py --port 8002"
timeout /t 1 /nobreak >nul

echo [4/7] Starting Backend Node 8003 (V2 zone)...
start "Node-8003" cmd /k "python backend\node.py --port 8003"
timeout /t 1 /nobreak >nul

echo [5/7] Starting Backend Node 8004 (V2 zone)...
start "Node-8004" cmd /k "python backend\node.py --port 8004"
timeout /t 1 /nobreak >nul

echo [6/7] Starting Backend Node 8005 (V3 zone)...
start "Node-8005" cmd /k "python backend\node.py --port 8005"
timeout /t 2 /nobreak >nul

echo [7/7] Starting Load Balancer (port 8000)...
start "LoadBalancer" cmd /k "python backend\load_balancer.py"
timeout /t 3 /nobreak >nul

echo.
echo ============================================================
echo   All backend services started!
echo   Load Balancer : http://localhost:8000
echo   Node 1 (V1)   : http://localhost:8001
echo   Node 2 (V1)   : http://localhost:8002
echo   Node 3 (V2)   : http://localhost:8003
echo   Node 4 (V2)   : http://localhost:8004
echo   Node 5 (V3)   : http://localhost:8005
echo ============================================================
echo.
echo   Topology:
echo   LB --5ms-- V1 --10ms-- Node-8001
echo                 --15ms-- Node-8002
echo      --5ms-- V2 --10ms-- Node-8003
echo                 --12ms-- Node-8004
echo      --8ms-- V3 --10ms-- Node-8005
echo.
echo Run 'start_dashboard.bat' to launch the frontend.
echo Run 'start_generator.bat' to start sending traffic.
echo.
pause
