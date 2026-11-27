param(
  [switch]$Production,
  [int]$RemoteDebuggingPort = 0,
  [switch]$Wait
)

$ErrorActionPreference = 'Stop'
$appRoot = Split-Path -Parent $PSScriptRoot
Set-Location $appRoot

# Garante que variáveis de shell herdadas (ex.: ELECTRON_RUN_AS_NODE) não desativem o runtime Electron.
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue

if ($Production) {
  Remove-Item Env:ATLAS_USER_DATA_DIR -ErrorAction SilentlyContinue
  Remove-Item Env:ATLAS_AUTHENTICATED_USER_ID -ErrorAction SilentlyContinue
  $targetUserDataDir = Join-Path $env:APPDATA 'Atlas Studio'
  $profileLabel = 'PRODUÇÃO'
} else {
  $targetUserDataDir = 'C:\Projetos\AtlasStudio-Piloto\user-data'
  $env:ATLAS_USER_DATA_DIR = $targetUserDataDir
  # Usa o usuário autenticado real da sessão Supabase; ao abrir Clipe com IA no perfil isolado,
  # o piloto Barulho Que Ele Fez é vinculado automaticamente e permanentemente ao usuário logado.
  Remove-Item Env:ATLAS_AUTHENTICATED_USER_ID -ErrorAction SilentlyContinue
  $profileLabel = 'BETA PILOTO ISOLADO'
}

function Restore-ExistingWindowByPid {
  param([int]$TargetPid)
  try {
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class AtlasWin32Focus {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

  private static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
  private static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);
  private const uint SWP_NOMOVE = 0x0002;
  private const uint SWP_NOSIZE = 0x0001;
  private const uint SWP_SHOWWINDOW = 0x0040;

  public static IntPtr FindMainWindow(uint targetPid) {
    IntPtr best = IntPtr.Zero;
    EnumWindows((hWnd, lParam) => {
      uint pid;
      GetWindowThreadProcessId(hWnd, out pid);
      if (pid != targetPid) return true;
      if (IsWindowVisible(hWnd) || IsIconic(hWnd)) {
        best = hWnd;
        return false;
      }
      return true;
    }, IntPtr.Zero);
    return best;
  }

  public static bool Activate(IntPtr hWnd) {
    if (hWnd == IntPtr.Zero) return false;
    ShowWindow(hWnd, IsIconic(hWnd) ? 9 : 5); // SW_RESTORE (9) ou SW_SHOW (5)
    SetWindowPos(hWnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
    SetWindowPos(hWnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
    BringWindowToTop(hWnd);
    SetForegroundWindow(hWnd);
    return true;
  }
}
"@ -ErrorAction SilentlyContinue | Out-Null

    $proc = Get-Process -Id $TargetPid -ErrorAction Stop
    $hwnd = [IntPtr]$proc.MainWindowHandle
    if ($hwnd -eq [IntPtr]::Zero) {
      $hwnd = [AtlasWin32Focus]::FindMainWindow([uint32]$TargetPid)
    }
    if ($hwnd -ne [IntPtr]::Zero) {
      return [AtlasWin32Focus]::Activate($hwnd)
    }
    return $false
  } catch {
    return $false
  }
}

# Detecção de instância única no MESMO perfil (preserva isolamento total entre Beta e Produção):
# verifica o lock oficial do Broker Central (`atlas-studio.db.owner.lock`) antes de abrir novo processo.
$expectedDbPath = [System.IO.Path]::GetFullPath((Join-Path $targetUserDataDir 'atlas-studio.db'))
$ownerLockPath = "$expectedDbPath.owner.lock"

if (Test-Path $ownerLockPath) {
  try {
    $lockData = Get-Content -Path $ownerLockPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $lockPid = [int]$lockData.pid
    $lockDbPath = if ($lockData.dbPath) { [System.IO.Path]::GetFullPath([string]$lockData.dbPath) } else { '' }
    if ($lockPid -gt 0 -and $lockDbPath -ieq $expectedDbPath) {
      $existingProc = Get-Process -Id $lockPid -ErrorAction SilentlyContinue
      if ($existingProc -and -not $existingProc.HasExited -and $existingProc.ProcessName -match 'electron|atlas') {
        $restored = Restore-ExistingWindowByPid -TargetPid $lockPid
        if ($restored) {
          Write-Host "[Atlas Studio · $profileLabel] Instância já aberta neste perfil (PID $lockPid). Janela restaurada em primeiro plano."
          exit 0
        }
        # Fallback nativo: se a janela estiver oculta/minimizada ou em outro contexto de foco Win32,
        # aciona o lock single-instance do próprio Electron, que dispara 'second-instance' no PID dono
        # para restaurar e focar a BrowserWindow sem abrir segundo escritor SQLite.
        $electronSignalExe = Join-Path $appRoot 'node_modules\electron\dist\electron.exe'
        if (Test-Path $electronSignalExe) {
          Start-Process -FilePath $electronSignalExe -ArgumentList '.' -WorkingDirectory $appRoot -Wait
        }
        Write-Host "[Atlas Studio · $profileLabel] Instância já aberta neste perfil (PID $lockPid). Foco encaminhado via trava nativa single-instance do Electron."
        exit 0
      }
    }
  } catch {
    # Lock corrompido ou órfão — prossegue para abertura normal; requestSingleInstanceLock() no Electron garante proteção adicional.
  }
}

$electronExe = Join-Path $appRoot 'node_modules\electron\dist\electron.exe'
if (-not (Test-Path $electronExe)) {
  throw "Electron não encontrado em $electronExe"
}

$argsList = @('.')
if ($RemoteDebuggingPort -gt 0) {
  $argsList += "--remote-debugging-port=$RemoteDebuggingPort"
}

Write-Host "[Atlas Studio · $profileLabel] Iniciando em $targetUserDataDir com sandbox normal e trava de instância única..."
if ($Wait) {
  Start-Process -FilePath $electronExe -ArgumentList $argsList -WorkingDirectory $appRoot -Wait
} else {
  Start-Process -FilePath $electronExe -ArgumentList $argsList -WorkingDirectory $appRoot
}
