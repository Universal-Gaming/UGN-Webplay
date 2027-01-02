param([switch]$Production)
. (Join-Path $PSScriptRoot '_common.ps1')
Push-Location (Get-UgnRoot)
try {
    Require-UgnNode
    if ($Production) {
        if (-not (Test-Path -LiteralPath 'dist/gateway/index.js' -PathType Leaf)) { throw 'Build the gateway before starting production mode.' }
        $previousNodeEnvironment = $env:NODE_ENV
        try {
            $env:NODE_ENV = 'production'
            Invoke-UgnNative 'node' @('--env-file-if-exists=.env', 'dist/gateway/index.js')
        } finally { $env:NODE_ENV = $previousNodeEnvironment }
    } else {
        Invoke-UgnNative 'node' @('--env-file-if-exists=.env', '--import', 'tsx', 'apps/gateway/index.ts')
    }
} finally { Pop-Location }
