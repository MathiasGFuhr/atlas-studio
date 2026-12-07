param([string]$Hash = '#/')

$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot
$Port = 5196
$ElectronExe = Join-Path $RepoRoot 'node_modules\electron\dist\electron.exe'
$ViteJs = Join-Path $RepoRoot 'node_modules\vite\bin\vite.js'
$ViteConfig = Join-Path $RepoRoot 'scripts\design-lab\vite.design-lab.config.ts'
$ShowcaseEntry = Join-Path $RepoRoot 'scripts\design-lab\open-design-lab-showcase.cjs'

Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue

$vite = Start-Process -FilePath 'node' `
  -ArgumentList $ViteJs, '--config', $ViteConfig, '--host', '127.0.0.1', '--port', "$Port", '--strictPort' `
  -WorkingDirectory $RepoRoot `
  -PassThru -WindowStyle Hidden

try {
  $ready = $false
  for ($i = 0; $i -lt 50; $i++) {
    try {
      $resp = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$Port/" -TimeoutSec 2
      if ($resp.StatusCode -eq 200) { $ready = $true; break }
    } catch {}
    Start-Sleep -Milliseconds 300
  }
  if (-not $ready) {
    throw "Servidor local do Design Lab não iniciou na porta $Port."
  }

  # O endereço vem por último: no Windows, o Electron encerra se houver opção depois de uma URL.
  Start-Process -FilePath $ElectronExe `
    -ArgumentList $ShowcaseEntry, '--hash', $Hash, '--base', "http://127.0.0.1:$Port/" `
    -WorkingDirectory $RepoRoot `
    -Wait
} finally {
  if ($vite -and -not $vite.HasExited) {
    Stop-Process -Id $vite.Id -Force -ErrorAction SilentlyContinue
  }
}
