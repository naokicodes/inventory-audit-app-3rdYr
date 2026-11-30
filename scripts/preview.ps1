<#
.SYNOPSIS
  Serve one PR's code on the preview port for a phone click-through.

.DESCRIPTION
  Checks the PR out into ..\preview-worktree (beside the repo, never the repo
  itself), reseeds a throwaway preview.db there, and starts that code on -Port
  (default 3100) in the background. Never port 3000, never the live
  inventory.db. One preview at a time: starting one stops the previous one,
  and it stays up until the next preview or a reboot.

  Comments the address on the PR when it answers, or the failure if it does not.
  Calls no Claude. Started by scripts/doorbell.ps1 when the PR gets the
  `preview` label, or by hand.

  Setup: docs/autopilot-guide.md.

.EXAMPLE
  .\scripts\preview.ps1 -Pr 52
#>
param(
  [Parameter(Mandatory = $true)][int]$Pr,
  [int]$Port = 3100,
  [string]$Repo = 'naokicodes/inventory-audit-app-3rdYr'
)

$ErrorActionPreference = 'Stop'

Set-Location (Split-Path $PSScriptRoot -Parent)
$repoRoot = (Get-Location).Path
$logDir = Join-Path $repoRoot '.run-queue-logs'
$pidFile = Join-Path $logDir 'preview.pid'
$logFile = Join-Path $logDir 'preview.log'
$errFile = Join-Path $logDir 'preview.err.log'   # Start-Process cannot send both streams to one file
$worktree = [IO.Path]::GetFullPath((Join-Path $repoRoot '..\preview-worktree'))
$dbPath = Join-Path $worktree 'server\db\preview.db'

# ---- Guards first: refuse on any. ----
if ($Port -eq 3000) { Write-Error 'preview refused: port 3000 is the live app. Use another -Port (default 3100).' }
if ($dbPath -match 'inventory\.db$') { Write-Error "preview refused: the preview database ($dbPath) must not be inventory.db." }
if ($worktree.TrimEnd('\') -eq $repoRoot.TrimEnd('\')) { Write-Error "preview refused: the worktree ($worktree) is the repo itself." }

function Invoke-Native([string]$What, [scriptblock]$Cmd) {
  & $Cmd
  if ($LASTEXITCODE -ne 0) { throw "$What failed (exit $LASTEXITCODE)" }
}

function Send-PrComment([string]$Body) {
  # Never throws: a comment that fails only warns, so it cannot stop a healthy preview.
  # (Under 'Stop', gh's stderr becomes a terminating error when the output is redirected.)
  $ErrorActionPreference = 'Continue'
  try {
    # Via a file: PowerShell 5.1 splits an argument at its embedded double quotes.
    $bodyFile = Join-Path $logDir 'preview-comment.txt'
    [IO.File]::WriteAllText($bodyFile, $Body, (New-Object System.Text.UTF8Encoding $false))
    & gh pr comment $Pr --repo $Repo --body-file $bodyFile
    if ($LASTEXITCODE -ne 0) { Write-Warning "Could not comment on PR #$Pr (gh exit $LASTEXITCODE)." }
  } catch {
    Write-Warning "Could not comment on PR #${Pr}: $($_.Exception.Message)"
  }
}

$proc = $null   # set once this preview's server starts; the catch below stops it on a failure

try {
  New-Item -ItemType Directory -Force -Path $logDir | Out-Null

  # ---- Stop the previous preview: only that PID, only if it is node.exe, and only if
  # it started no later than the pid file was written. After a restart Windows can give
  # the same number to another program, which then started after the file was written. ----
  if (Test-Path $pidFile) {
    $oldPid = 0
    if ([int]::TryParse("$(Get-Content $pidFile -TotalCount 1)".Trim(), [ref]$oldPid)) {
      $old = Get-Process -Id $oldPid -ErrorAction SilentlyContinue
      if ($old) {
        $started = $null
        try { $started = $old.StartTime } catch { $started = $null }   # unreadable: do not stop it
        $written = (Get-Item $pidFile).LastWriteTime
        if ($old.ProcessName -eq 'node' -and $started -and $started -le $written) {
          Stop-Process -Id $oldPid -Force
          $old.WaitForExit(10000) | Out-Null   # it holds preview.db and node_modules open
        } else {
          Write-Host "Old preview PID $oldPid is another program now - left it running."
        }
      }
    }
    Remove-Item $pidFile -Force
  }
  # Something else still listening on the port (web server or not) would be mistaken for this preview.
  $busy = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
  if ($busy.Count -gt 0) { throw "port $Port is already in use by a process this script did not start" }

  # ---- Check out the PR into the worktree. ----
  Invoke-Native 'git fetch' { git fetch origin "+pull/$Pr/head:preview-$Pr" }
  if (Test-Path $worktree) {
    Invoke-Native 'git checkout' { git -C $worktree checkout --detach "preview-$Pr" }
  } else {
    Invoke-Native 'git worktree prune' { git worktree prune }   # a deleted folder stays registered otherwise
    Invoke-Native 'git worktree add' { git worktree add --detach $worktree "preview-$Pr" }
  }

  Push-Location $worktree
  $prevPort = $env:PORT
  $prevDb = $env:DB_PATH
  try {
    Invoke-Native 'npm ci' { npm ci }

    # Set for the reseed and the server only, restored below. The reseed refusal
    # in server/db/dbPath.js still blocks the live file on its own.
    $env:DB_PATH = $dbPath
    $env:PORT = "$Port"
    Invoke-Native 'npm run reseed' { npm run reseed }
    # Test accounts for the click-through. Same DB_PATH (preview.db); refuses
    # the live file and beta.db on its own. A failure fails the preview, like
    # the reseed above.
    Invoke-Native 'npm run seed:test' { npm run seed:test }

    $proc = Start-Process -FilePath 'node' -ArgumentList 'server/index.js' -WorkingDirectory $worktree `
              -RedirectStandardOutput $logFile -RedirectStandardError $errFile -WindowStyle Hidden -PassThru
  } finally {
    $env:PORT = $prevPort
    $env:DB_PATH = $prevDb
    Pop-Location
  }
  Set-Content -Path $pidFile -Value $proc.Id -Encoding ASCII

  # ---- Wait until it answers, 60 s max. Only this preview's own process counts:
  # it must still be running and be the one listening on the port. ----
  $up = $false
  $deadline = (Get-Date).AddSeconds(60)
  while (-not $up -and (Get-Date) -lt $deadline -and -not $proc.HasExited) {
    $owners = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
                ForEach-Object { $_.OwningProcess })
    if ($owners -contains $proc.Id) {
      try {
        Invoke-WebRequest -Uri "http://localhost:$Port/" -UseBasicParsing -TimeoutSec 3 | Out-Null
        $up = -not $proc.HasExited
      } catch { }
    }
    if (-not $up) { Start-Sleep -Seconds 2 }
  }
  if (-not $up) { throw "the server did not answer on port $Port within 60 s (see .run-queue-logs/preview.log and preview.err.log)" }

  $where = if ($env:AUTOPILOT_PREVIEW_URL) { "up at $($env:AUTOPILOT_PREVIEW_URL)" } else { "up on port $Port" }
  Send-PrComment "Preview of PR #$Pr is $where (reseeded sample data). After clicking through, comment `"Click-through: <what you saw>`"."
  Write-Host "Preview of PR #$Pr is $where (PID $($proc.Id))."
  exit 0
} catch {
  $failure = $_
  # A failure after the start leaves nothing behind: stop this preview's server and drop its pid file.
  if ($proc) {
    try {
      if (-not $proc.HasExited) {
        Stop-Process -Id $proc.Id -Force
        $proc.WaitForExit(10000) | Out-Null
      }
    } catch { Write-Warning "Could not stop preview PID $($proc.Id): $($_.Exception.Message)" }
    Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
  }
  Send-PrComment "Preview of PR #$Pr failed: $($failure.Exception.Message)"
  Write-Error "Preview of PR #$Pr failed: $($failure.Exception.Message)" -ErrorAction Continue
  exit 1
}
