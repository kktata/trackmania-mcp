# load-env.ps1 - 从 User 级环境变量载入当前会话（不含明文）
# 用法: . .\load-env.ps1
$names = @("TM_SERVICE_LOGIN","TM_SERVICE_PASSWORD","TM_USER_AGENT","TM_OAUTH_CLIENT_ID","TM_OAUTH_CLIENT_SECRET")
$missing = @()
foreach ($n in $names) {
  $v = [Environment]::GetEnvironmentVariable($n, "User")
  if ([string]::IsNullOrEmpty($v)) { $missing += $n } else { Set-Item -Path ("Env:" + $n) -Value $v }
}
if ($missing.Count -gt 0) { Write-Host ("[warn] missing: " + ($missing -join ", ")) -ForegroundColor Yellow } else { Write-Host "env loaded (5 vars)" -ForegroundColor Green }
