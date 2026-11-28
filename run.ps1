# Menu chay E2E test 1 lenh (Windows PowerShell). cmd dung run.bat; Linux/macOS dung run.sh.
#   .\run.ps1            -> mo menu
#   .\run.ps1 --help     -> xem co chay khong menu (--project, --case, --yes ...)
# Neu bi chan script: powershell -ExecutionPolicy Bypass -File .\run.ps1
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error '[LOI] Chua cai Node.js (can ban >= 20). Tai tai https://nodejs.org roi chay lai.'
  exit 1
}

# parseInt('24.14.1') = 24 (dong nhat voi run.bat).
$nodeMajor = 0
try { $nodeMajor = [int](node -p "parseInt(process.versions.node)") } catch { $nodeMajor = 0 }
if ($nodeMajor -lt 1) {
  Write-Error '[LOI] Khong doc duoc phien ban Node.js (lenh "node -p" khong tra ket qua). Kiem tra lai cai dat Node.js >= 20.'
  exit 1
}
if ($nodeMajor -lt 20) {
  Write-Error "[LOI] Node.js hien tai la $(node -v), can ban >= 20."
  exit 1
}

if (-not (Test-Path -LiteralPath 'node_modules')) {
  Write-Error '[LOI] Chua cai thu vien. Chay: npm install; npm run install:browsers'
  exit 1
}

# `npx` tren Windows la npx.cmd; goi qua & de truyen nguyen tham so.
& npx tsx core/cli/run.ts @args
exit $LASTEXITCODE
