. (Join-Path $PSScriptRoot '_common.ps1')
Push-Location (Get-UgnRoot)
try {
    Require-UgnNode; Require-UgnTool 'npm.cmd'
    Invoke-UgnNative 'npm.cmd' @('run', 'build')
    Write-Host 'Built dist/web and dist/gateway. This build does not certify target-version gameplay.'
} finally { Pop-Location }
