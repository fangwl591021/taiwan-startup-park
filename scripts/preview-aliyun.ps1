# Run from PowerShell. No secret is written to disk, passed as a CLI argument or sent to the browser.
[CmdletBinding()]
param([ValidateRange(1024,65535)][int]$Port = 8796)
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    if (-not (Test-Path -LiteralPath 'dist/worker.js')) {
        & npm.cmd run build
        if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
    }
    $secret = Read-Host 'Alibaba Cloud Singapore API key (taiwan-startup). Enter to skip' -AsSecureString
    $child = [System.Diagnostics.ProcessStartInfo]::new()
    $child.FileName = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
    $child.Arguments = 'scripts/dev.mjs'
    $child.WorkingDirectory = (Get-Location).Path
    $child.UseShellExecute = $false
    $child.EnvironmentVariables['DEMO_DB'] = ':memory:'
    $child.EnvironmentVariables['VISITOR_PREVIEW'] = 'on'
    $child.EnvironmentVariables['PORT'] = [string]$Port
    $child.EnvironmentVariables['QWEN_OPERATOR_ID'] = 'op-a'
    $child.EnvironmentVariables.Remove('DASHSCOPE_API_KEY')
    if ($secret.Length -gt 0) {
        $child.EnvironmentVariables['DASHSCOPE_API_KEY'] = [System.Net.NetworkCredential]::new('', $secret).Password.Trim()
    }
    $server = [System.Diagnostics.Process]::Start($child)
    $child.EnvironmentVariables.Remove('DASHSCOPE_API_KEY')
    $secret.Dispose()
    $server.WaitForExit()
} finally {
    if ($null -ne $server -and -not $server.HasExited) { $server.Kill() }
    Pop-Location
}
