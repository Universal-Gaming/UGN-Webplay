. (Join-Path $PSScriptRoot '_common.ps1')
Push-Location (Get-UgnRoot)
try {
    Require-UgnNode
    Require-UgnTool 'npm.cmd'
    if (-not (Test-Path -LiteralPath '.env' -PathType Leaf)) {
        if (-not (Test-Path -LiteralPath '.env.example' -PathType Leaf)) { throw 'The .env.example template is missing.' }
        Copy-Item -LiteralPath '.env.example' -Destination '.env'
        Write-Host 'Created .env from the template. Review its local-only configuration before starting.'
    }
    Invoke-UgnNative 'npm.cmd' @('ci')
    Write-Host 'Dependencies installed from the lockfile. Run scripts/windows/dev.ps1 to start local development.'
} finally { Pop-Location }
