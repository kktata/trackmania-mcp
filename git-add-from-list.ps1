# ============================================================
# git-add-from-list.ps1
# 按 GIT_FILES.txt 清单精确 git add（绝不使用 git add -A）
# 用法：在项目根目录执行  . .\git-add-from-list.ps1
# ============================================================

$ErrorActionPreference = "Stop"
$listFile = Join-Path $PSScriptRoot "GIT_FILES.txt"

if (-not (Test-Path $listFile)) {
    Write-Host "GIT_FILES.txt not found" -ForegroundColor Red
    exit 1
}

# 解析清单（跳过注释与空行）
$files = Get-Content $listFile -Encoding UTF8 |
    Where-Object { $_.Trim() -ne "" -and $_.Trim() -notmatch "^#" } |
    ForEach-Object { $_.Trim() }

Write-Host "清单条目: $($files.Count) 个" -ForegroundColor Cyan

# ---- 校验：清单中的文件必须全部存在 ----
$missing = @()
foreach ($f in $files) {
    if (-not (Test-Path $f)) { $missing += $f }
}
if ($missing.Count -gt 0) {
    Write-Host "`n[MISSING] 以下清单文件不存在，中止:" -ForegroundColor Red
    $missing | ForEach-Object { Write-Host "  $_" -ForegroundColor Red }
    exit 1
}

# ---- 逐文件 add（不用 -A，不用目录通配） ----
foreach ($f in $files) {
    git add -- $f
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[FAIL] git add $f" -ForegroundColor Red
        exit 1
    }
}
Write-Host "git add 完成（$($files.Count) 个文件）" -ForegroundColor Green

# ---- 展示暂存区，供人工确认 ----
Write-Host "`n===== 暂存区清单（git diff --cached）=====" -ForegroundColor Cyan
$staged = git diff --cached --name-only
$staged

# ---- 一致性校验：暂存数 == 清单数 ----
if ($staged.Count -ne $files.Count) {
    Write-Host "`n[WARN] 暂存 $($staged.Count) 个，清单 $($files.Count) 个，存在差异！" -ForegroundColor Yellow
    Write-Host "差异（清单有但未暂存）:" -ForegroundColor Yellow
    $diff = Compare-Object $files $staged | Where-Object SideIndicator -eq "<="
    $diff | ForEach-Object { Write-Host "  未暂存: $($_.InputObject)" }
    exit 1
} else {
    Write-Host "`n[PASS] 暂存数与清单一致（$($files.Count)）" -ForegroundColor Green
    Write-Host "确认无误后执行: git commit -m `"...`"" -ForegroundColor Cyan
}