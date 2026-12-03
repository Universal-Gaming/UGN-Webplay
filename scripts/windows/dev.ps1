. (Join-Path $PSScriptRoot '_common.ps1')
Push-Location (Get-UgnRoot)
try { Require-UgnNode; Invoke-UgnNative 'node' @('scripts/dev.mjs') }
finally { Pop-Location }
