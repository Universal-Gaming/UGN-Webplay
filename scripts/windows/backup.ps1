param([string]$DestinationDirectory)
. (Join-Path $PSScriptRoot '_common.ps1')
Push-Location (Get-UgnRoot)
try {
    Require-UgnNode; Assert-UgnGitOrigin
    $backupArguments = @('scripts/backup.mjs')
    if ($DestinationDirectory) { $backupArguments += $DestinationDirectory }
    Invoke-UgnNative 'node' $backupArguments
} finally { Pop-Location }
