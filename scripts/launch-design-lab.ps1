$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot
$DataRoot = 'D:\Projetos\AtlasStudio-Design-Data'
$UserDataDir = Join-Path $DataRoot 'user-data'
$WorkspaceDir = Join-Path $DataRoot 'workspace'

New-Item -ItemType Directory -Force -Path $UserDataDir, $WorkspaceDir | Out-Null

$ElectronExe = Join-Path $RepoRoot 'node_modules\electron\dist\electron.exe'
$MainBundle = Join-Path $RepoRoot 'dist-electron\main.js'
$RendererBundle = Join-Path $RepoRoot 'dist\index.html'

if (-not (Test-Path $ElectronExe)) {
  throw "Electron não encontrado em: $ElectronExe"
}
if (-not (Test-Path $MainBundle) -or -not (Test-Path $RendererBundle)) {
  throw "Build do Design Lab ausente. Execute 'npm.cmd run build' em $RepoRoot antes de abrir."
}

$env:ATLAS_USER_DATA_DIR = $UserDataDir
$env:ATLAS_WORKSPACE_ROOT = $WorkspaceDir
$env:ATLAS_DESIGN_LAB = '1'
$env:ATLAS_PROFILE = 'design-lab'
$env:ATLAS_ISOLATED_TEST_INSTANCE = '1'
$env:ATLAS_DISABLE_BOOT_QUEUE_RESTORE = '1'
$env:ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS = '1'
$env:ATLAS_DISABLE_INPROCESS_BROKER = '1'
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue

Start-Process -FilePath $ElectronExe -ArgumentList '.' -WorkingDirectory $RepoRoot
