param(
  [switch]$Production
)

$ErrorActionPreference = 'Stop'
$appRoot = Split-Path -Parent $PSScriptRoot
Set-Location $appRoot

# Garante que variáveis de shell herdadas (ex.: ELECTRON_RUN_AS_NODE) não desativem o runtime Electron.
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue

if ($Production) {
  Remove-Item Env:ATLAS_USER_DATA_DIR -ErrorAction SilentlyContinue
  Remove-Item Env:ATLAS_AUTHENTICATED_USER_ID -ErrorAction SilentlyContinue
  Write-Host '[Atlas Studio] Iniciando em modo PRODUÇÃO (AppData\Roaming\Atlas Studio) com sandbox normal do Electron...'
} else {
  $env:ATLAS_USER_DATA_DIR = 'C:\Projetos\AtlasStudio-Piloto\user-data'
  # Alinha o escopo do workspace Clipe com IA ao piloto isolado após o login normal no Atlas.
  $env:ATLAS_AUTHENTICATED_USER_ID = 'user_mathias_authenticated'
  Write-Host "[Atlas Studio] Iniciando versão BETA com banco ISOLADO do piloto ($env:ATLAS_USER_DATA_DIR) e sandbox normal do Electron..."
}

$electronExe = Join-Path $appRoot 'node_modules\electron\dist\electron.exe'
if (-not (Test-Path $electronExe)) {
  throw "Electron não encontrado em $electronExe"
}

Start-Process -FilePath $electronExe -ArgumentList '.' -WorkingDirectory $appRoot
