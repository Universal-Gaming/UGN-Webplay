Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$script:UgnProjectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
if (-not (Test-Path -LiteralPath (Join-Path $script:UgnProjectRoot 'package.json') -PathType Leaf)) {
    throw 'The UGN project root could not be verified.'
}

function Get-UgnRoot { return $script:UgnProjectRoot }

function Require-UgnTool {
    param([Parameter(Mandatory = $true)][string]$Name)
    if (-not (Get-Command -Name $Name -CommandType Application -ErrorAction SilentlyContinue)) {
        throw "Required command is unavailable: $Name"
    }
}

function Invoke-UgnNative {
    param([Parameter(Mandatory = $true)][string]$Command, [string[]]$CommandArguments = @())
    & $Command @CommandArguments
    if ($LASTEXITCODE -ne 0) { throw "$Command exited with code $LASTEXITCODE. The operation stopped." }
}

function Require-UgnNode {
    Require-UgnTool 'node'
    $nodeVersion = & node --version
    if ($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch '^v(?:24|25|26)\.') { throw 'Node.js 24 through 26 is required; use the pinned project runtime.' }
}

function Assert-UgnGitOrigin {
    Require-UgnTool 'git'
    $gitTop = & git rev-parse --show-toplevel
    if ($LASTEXITCODE -ne 0) { throw 'This project has no Git checkout.' }
    if (-not [System.IO.Path]::GetFullPath($gitTop).Equals((Get-UgnRoot), [System.StringComparison]::OrdinalIgnoreCase)) {
        throw 'The active Git repository does not match this project.'
    }
    $originUrl = & git remote get-url origin
    if ($LASTEXITCODE -ne 0) { throw 'The authorized origin remote is missing.' }
    $approvedOrigins = @('https://github.com/Universal-Gaming/UGN-Webplay.git', 'git@github.com:Universal-Gaming/UGN-Webplay.git')
    if (-not ($approvedOrigins | Where-Object { $_.Equals($originUrl, [System.StringComparison]::OrdinalIgnoreCase) })) {
        throw 'The origin remote is not the authorized Universal-Gaming/UGN-Webplay repository.'
    }
    $pushOrigins = @(& git remote get-url --push --all origin)
    if ($LASTEXITCODE -ne 0 -or $pushOrigins.Count -lt 1) { throw 'The origin push destination could not be verified.' }
    foreach ($pushOrigin in $pushOrigins) {
        if (-not ($approvedOrigins | Where-Object { $_.Equals($pushOrigin, [System.StringComparison]::OrdinalIgnoreCase) })) {
            throw 'An origin push destination differs from the authorized UGN repository.'
        }
    }
}
