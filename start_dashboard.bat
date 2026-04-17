@echo off
echo ============================================================
echo   Starting React Dashboard (Vite Dev Server)
echo ============================================================
echo.
cd /d "%~dp0dashboard"
echo Installing npm packages if needed...
call npm install --silent
echo.
echo Starting dev server at http://localhost:5173
echo.
cmd /k "npm run dev"
