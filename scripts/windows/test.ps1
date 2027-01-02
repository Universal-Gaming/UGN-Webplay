param([switch]$Browser)
. (Join-Path $PSScriptRoot '_common.ps1')
Push-Location (Get-UgnRoot)
try {
    Require-UgnNode; Require-UgnTool 'npm.cmd'
    Invoke-UgnNative 'npm.cmd' @('run', 'lint')
    Invoke-UgnNative 'npm.cmd' @('run', 'typecheck')
    Invoke-UgnNative 'npm.cmd' @('test')
    if ($Browser) { Invoke-UgnNative 'npm.cmd' @('run', 'test:browser') }
} finally { Pop-Location }
