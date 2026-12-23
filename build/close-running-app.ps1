# Usado pelo instalador (build/installer.nsh). Fecha o Atlas e tudo que roda da pasta dele,
# inclusive o FlowPilot, que continua vivo depois que a janela fecha. Sai com 0 quando nada restou.
param([string]$InstallDir, [int]$InstallerPid = 0, [int]$GraceSeconds = 12)
$ErrorActionPreference = 'SilentlyContinue'
if ([string]::IsNullOrWhiteSpace($InstallDir)) { exit 0 }
$root = $InstallDir.TrimEnd('\') + '\'

function Get-AtlasProcess {
  Get-CimInstance -ClassName Win32_Process | Where-Object {
    $_.ExecutablePath -and
    $_.ExecutablePath.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) -and
    $_.ProcessId -ne $InstallerPid -and
    $_.Name -notlike 'Uninstall *'
  }
}

# @() em toda contagem: no PowerShell 5.1 um processo sozinho não tem Count.
$running = @(Get-AtlasProcess)
if ($running.Count -eq 0) { exit 0 }

# Fechamento normal primeiro, para o Atlas gravar o banco. O FlowPilot não tem janela e não entra na espera.
$app = @($running | Where-Object { $_.CommandLine -notlike '*\flowpilot\*' })
foreach ($item in $app) { $null = (Get-Process -Id $item.ProcessId).CloseMainWindow() }
$limit = (Get-Date).AddSeconds($GraceSeconds)
while ((Get-Date) -lt $limit) {
  if (@(Get-AtlasProcess | Where-Object { $_.CommandLine -notlike '*\flowpilot\*' }).Count -eq 0) { break }
  Start-Sleep -Milliseconds 300
}

for ($attempt = 0; $attempt -lt 10; $attempt++) {
  $left = @(Get-AtlasProcess)
  if ($left.Count -eq 0) { Start-Sleep -Milliseconds 300; exit 0 }
  foreach ($item in $left) {
    # O Chrome próprio do FlowPilot é avisado para fechar e liberar o perfil.
    foreach ($child in @(Get-CimInstance -ClassName Win32_Process -Filter "ParentProcessId=$($item.ProcessId)")) {
      if ($child.CommandLine -like '*\FlowPilot\profiles\*') { $null = (Get-Process -Id $child.ProcessId).CloseMainWindow() }
    }
    Stop-Process -Id $item.ProcessId -Force
  }
  Start-Sleep -Milliseconds 500
}
exit 1
