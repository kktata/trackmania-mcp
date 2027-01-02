# start-http-bridge.ps1 - Generic lifecycle script for HTTP->stdio MCP bridge
# Pure ASCII on purpose: PowerShell 5.1 misreads UTF-8-without-BOM scripts containing non-ASCII chars.
#
# Generic modes (NO host platform is hardcoded by default):
#   - Default (no flags)  : lazy child spawn + idle timeout recycle (child sleeps after idle, auto-wakes on next request)
#   - -ParentPids <pids>  : exit/recycle when ANY of the given host PIDs all disappear
#   - -ParentNames <names>: exit/recycle when NONE of the given process names exist (e.g. -ParentNames "chrome,MyAgent")
#   - -ForQianwen         : convenience preset ONLY for Qianwen users (= -ParentNames qianwen.exe, watching main exe without --type=)
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\start-http-bridge.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\start-http-bridge.ps1 -Check
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\start-http-bridge.ps1 -Stop
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\start-http-bridge.ps1 -Restart
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\start-http-bridge.ps1 -ForQianwen
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\start-http-bridge.ps1 -ParentNames "my-agent" -IdleTimeoutMin 30 -IdleAction recycle
param(
    [switch]$Check,
    [switch]$Stop,
    [switch]$Restart,
    [switch]$ForQianwen,
    [string]$ParentPids = "",
    [string]$ParentNames = "",
    [int]$IdleTimeoutMin = 30,
    [ValidateSet("recycle", "exit")]
    [string]$IdleAction = "recycle",
    [ValidateSet("exit", "recycle")]
    [string]$OnParentExit = "exit",
    [int]$Port = 8767
)

$ErrorActionPreference = "Stop"
$ProjectDir = $PSScriptRoot
$Entry = Join-Path $ProjectDir "dist\http-bridge.js"
$LogDir = Join-Path $env:LOCALAPPDATA "mcp-trackmania"
$PidFile = Join-Path $LogDir ("http-bridge-" + $Port + ".pid")
if ($Port -eq 8767) { $PidFile = Join-Path $LogDir "http-bridge.pid" }
$BridgeLog = Join-Path $LogDir ("http-bridge-" + $Port + ".log")
if ($Port -eq 8767) { $BridgeLog = Join-Path $LogDir "http-bridge.err.log" }
$NodeExe = (Get-Command node.exe -ErrorAction Stop).Source

function Test-BridgePort {
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $client.Connect("127.0.0.1", $Port)
        return $true
    } catch {
        return $false
    } finally {
        $client.Close()
    }
}

function Get-QianwenMainProcessIds {
    $procs = Get-CimInstance Win32_Process -Filter "Name='qianwen.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -and ($_.CommandLine -notmatch '--type=') }
    return (@($procs | ForEach-Object { [string]$_.ProcessId }) -join ",")
}

function Get-BridgeStatusInfo {
    try {
        return Invoke-RestMethod -Method Get -Uri "http://127.0.0.1:$Port/__bridge/status" -TimeoutSec 3
    } catch {
        return $null
    }
}

function Get-RelatedBridgePids {
    $all = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue
    $bridgePids = New-Object System.Collections.Generic.List[int]
    foreach ($p in $all) {
        $cmd = [string]$p.CommandLine
        if ($cmd -and $cmd.Contains($Entry)) {
            $bridgePids.Add([int]$p.ProcessId)
        }
    }
    if (Test-Path -LiteralPath $PidFile) {
        $raw = (Get-Content -LiteralPath $PidFile -Raw -ErrorAction SilentlyContinue)
        if ($raw) {
            $pidNum = 0
            if ([int]::TryParse($raw.Trim(), [ref]$pidNum)) {
                $proc = Get-Process -Id $pidNum -ErrorAction SilentlyContinue
                if ($proc -and $proc.ProcessName -eq "node" -and -not $bridgePids.Contains($pidNum)) {
                    $bridgePids.Add($pidNum)
                }
            }
        }
    }
    return $bridgePids
}

function Invoke-BridgeStop {
    $extraPids = New-Object System.Collections.Generic.List[int]
    if (Test-BridgePort) {
        $st = Get-BridgeStatusInfo
        if ($st -and $st.childPid) { $extraPids.Add([int]$st.childPid) }
        try {
            $null = Invoke-WebRequest -Method Post -Uri "http://127.0.0.1:$Port/__bridge/shutdown" -TimeoutSec 3 -UseBasicParsing
            Write-Host "Sent graceful shutdown request to http://127.0.0.1:$Port/__bridge/shutdown"
        } catch {
            Write-Host "Graceful shutdown endpoint unreachable, will escalate to taskkill."
        }
        $deadline = (Get-Date).AddSeconds(10)
        while ((Get-Date) -lt $deadline) {
            if (-not (Test-BridgePort)) { break }
            Start-Sleep -Milliseconds 300
        }
    }

    $targets = @(Get-RelatedBridgePids) + @($extraPids.ToArray())
    $targets = @($targets | Select-Object -Unique)
    foreach ($targetPid in $targets) {
        $proc = Get-Process -Id $targetPid -ErrorAction SilentlyContinue
        if ($proc -and $proc.ProcessName -eq "node") {
            Write-Host "Force killing remaining process tree PID=$targetPid"
            & taskkill.exe /PID $targetPid /T /F 2>$null | Out-Null
        }
    }
    Start-Sleep -Milliseconds 500

    if (Test-Path -LiteralPath $PidFile) {
        Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
    }

    $stillListening = Test-BridgePort
    $left = @($targets | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue })
    Write-Host ("Bridge port {0} listening after stop: {1}; remaining tracked processes: {2}" -f $Port, $stillListening, $left.Count)
    if ($stillListening -or $left.Count -gt 0) { exit 1 }
}

if ($Check) {
    $ok = Test-BridgePort
    $bPids = @(Get-RelatedBridgePids)
    Write-Host ("Bridge port 127.0.0.1:{0} listening: {1}" -f $Port, $ok)
    Write-Host ("Bridge PIDs: [{0}]" -f ($bPids -join ", "))
    if ($ok) {
        $st = Get-BridgeStatusInfo
        if ($st) {
            Write-Host ("childRunning={0}, childPid={1}, activeCalls={2}" -f $st.childRunning, $st.childPid, $st.activeCalls)
        }
    }
    if (-not $ok) { exit 1 }
    exit 0
}

if ($Stop) {
    Invoke-BridgeStop
    exit 0
}

if ($Restart) {
    Invoke-BridgeStop
}

if (Test-BridgePort) {
    Write-Host "Bridge already running at http://127.0.0.1:$Port/mcp (use -Restart to change lifecycle config)"
    exit 0
}

if (-not (Test-Path -LiteralPath $Entry)) {
    Write-Host "[FAIL] Missing $Entry. Run 'npm run build' first." -ForegroundColor Red
    exit 1
}

New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
$names = @('TM_SERVICE_LOGIN', 'TM_SERVICE_PASSWORD', 'TM_USER_AGENT', 'TM_OAUTH_CLIENT_ID', 'TM_OAUTH_CLIENT_SECRET')
foreach ($n in $names) {
    $v = [Environment]::GetEnvironmentVariable($n, 'User')
    if (-not [string]::IsNullOrEmpty($v)) { Set-Item -Path "Env:\$n" -Value $v }
}

# Compose optional lifecycle options (generic: pass nothing to use pure HTTP/idle-based lifecycle)
$argList = @("`"$Entry`"", "--port", [string]$Port)
$resolvedPids = $ParentPids
$resolvedNames = $ParentNames

if ($ForQianwen) {
    # Preset: Qianwen main process uses qianwen.exe without --type=; pass explicit live PIDs to avoid matching renderer children
    $qPids = Get-QianwenMainProcessIds
    if (-not [string]::IsNullOrEmpty($qPids)) {
        $resolvedPids = $qPids
    } else {
        $resolvedNames = "qianwen.exe"
    }
}

if (-not [string]::IsNullOrWhiteSpace($resolvedPids)) { $argList += @("--parent-pid", $resolvedPids) }
if (-not [string]::IsNullOrWhiteSpace($resolvedNames)) { $argList += @("--parent-name", $resolvedNames) }
if (-not [string]::IsNullOrWhiteSpace($resolvedPids) -or -not [string]::IsNullOrWhiteSpace($resolvedNames)) {
    $argList += @("--on-parent-exit", $OnParentExit)
}
$argList += @("--idle-timeout-ms", [string]($IdleTimeoutMin * 60000), "--idle-action", $IdleAction)

$env:TM_BRIDGE_LOG_FILE = $BridgeLog
$env:TM_MCP_HTTP_PORT = [string]$Port

# NOTE: Do NOT pass -RedirectStandardOutput / -RedirectStandardError to Start-Process here.
# Holding pipe handles in the caller keeps the invoking shell's stdout open (false timeout).
# The bridge writes its own log file via TM_BRIDGE_LOG_FILE.
$p = Start-Process -FilePath $NodeExe -ArgumentList $argList -WorkingDirectory $ProjectDir `
    -WindowStyle Hidden -PassThru
Set-Content -LiteralPath $PidFile -Value $p.Id -Encoding ascii

$deadline = (Get-Date).AddSeconds(25)
while ((Get-Date) -lt $deadline) {
    if (Test-BridgePort) {
        Write-Host "[OK] Bridge ready at http://127.0.0.1:$Port/mcp (PID=$($p.Id))"
        Write-Host "     Args: $($argList -join ' ')"
        Write-Host "     Log: $BridgeLog"
        exit 0
    }
    $alive = Get-Process -Id $p.Id -ErrorAction SilentlyContinue
    if (-not $alive) { break }
    Start-Sleep -Milliseconds 500
}

Write-Host "[FAIL] Bridge failed to start or exited early. See log: $BridgeLog" -ForegroundColor Red
exit 1
