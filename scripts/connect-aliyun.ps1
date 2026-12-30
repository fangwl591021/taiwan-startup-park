# This script accepts the value only through masked input. Never enter a key in chat.
[CmdletBinding()]
param([switch]$BindProduction)
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    Write-Host 'Taiwan Startup Park | Alibaba Cloud Singapore | taiwan-startup'
    Write-Host 'Three Qwen checks with fictional cases. API usage may apply.'
    if ($BindProduction) { Write-Host 'If all three pass, bind to Cloudflare Worker taiwan-startup-park.' }
    $secret = Read-Host 'Paste full API key (hidden) or press Enter to cancel' -AsSecureString
    if ($secret.Length -eq 0) { Write-Host 'Cancelled'; exit 2 }
    $child = [System.Diagnostics.ProcessStartInfo]::new()
    $child.FileName = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
    $child.WorkingDirectory = (Get-Location).Path
    $child.UseShellExecute = $false
    $child.RedirectStandardInput = $true
    $child.Arguments = 'scripts/verify-aliyun-key.mjs'
    if ($BindProduction) { $child.Arguments += ' --bind-production' }
    $proc = [System.Diagnostics.Process]::Start($child)
    try { $proc.StandardInput.WriteLine([System.Net.NetworkCredential]::new('', $secret).Password) }
    finally { $proc.StandardInput.Close(); $secret.Dispose() }
    $proc.WaitForExit()
    exit $proc.ExitCode
} finally { Pop-Location }
