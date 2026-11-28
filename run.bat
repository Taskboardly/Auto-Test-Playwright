@echo off
rem Menu chay E2E test 1 lenh (Windows cmd). PowerShell dung run.ps1; Linux/macOS dung run.sh.
rem   run.bat            -> mo menu
rem   run.bat --help     -> xem co chay khong menu (--project, --case, --yes ...)
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [LOI] Chua cai Node.js ^(can ban ^>= 20^). Tai tai https://nodejs.org roi chay lai.
  exit /b 1
)

rem parseInt('24.14.1') = 24 -> khong can split('.') (tranh long dau nhay don trong FOR /F).
set "NODE_MAJOR="
for /f "delims=" %%v in ('node -p "parseInt(process.versions.node)"') do set "NODE_MAJOR=%%v"
if not defined NODE_MAJOR (
  echo [LOI] Khong doc duoc phien ban Node.js ^(lenh "node -p" khong tra ket qua^). Kiem tra lai cai dat Node.js ^>= 20.
  exit /b 1
)
if %NODE_MAJOR% LSS 20 (
  echo [LOI] Node.js hien tai qua cu ^(v%NODE_MAJOR%^), can ban ^>= 20.
  exit /b 1
)

if not exist node_modules (
  echo [LOI] Chua cai thu vien. Chay: npm install ^&^& npm run install:browsers
  exit /b 1
)

call npx tsx core/cli/run.ts %*
exit /b %ERRORLEVEL%
