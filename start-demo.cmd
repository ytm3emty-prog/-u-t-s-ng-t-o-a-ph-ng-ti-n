@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Can cai Node.js 20 tro len de chay demo.
  pause
  exit /b 1
)
echo Mo trinh duyet tai http://127.0.0.1:4317
echo Nhan Ctrl+C de dung server.
node server.mjs
pause
