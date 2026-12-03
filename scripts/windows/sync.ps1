. (Join-Path $PSScriptRoot '_common.ps1')
Push-Location (Get-UgnRoot)
try {
    Require-UgnNode; Assert-UgnGitOrigin
    $developmentBranch = & git branch --show-current
    if ($LASTEXITCODE -ne 0 -or -not $developmentBranch -or $developmentBranch -notmatch '^feature/[A-Za-z0-9._/-]+$') {
        throw 'Synchronization is restricted to a named feature/* development branch. Main, production and detached HEAD are not pushed.'
    }
    Invoke-UgnNative 'node' @('scripts/git-safety.mjs')
    # Constrain fetch writes to remote-tracking refs, even if a local fetch refspec was changed.
    Invoke-UgnNative 'git' @('fetch', '--no-tags', 'origin', 'refs/heads/*:refs/remotes/origin/*')
    & git show-ref --verify --quiet "refs/remotes/origin/$developmentBranch"
    $remoteRefResult = $LASTEXITCODE
    if ($remoteRefResult -eq 0) {
        & git merge-base --is-ancestor "origin/$developmentBranch" 'HEAD'
        if ($LASTEXITCODE -ne 0) { throw 'The remote development branch is ahead or diverged. Inspect and reconcile it manually; nothing was merged or force-pushed.' }
    } elseif ($remoteRefResult -ne 1) { throw 'The remote development branch could not be inspected.' }
    Invoke-UgnNative 'git' @('-c', 'push.followTags=false', '-c', 'remote.origin.mirror=false', 'push', '--no-force', '--set-upstream', 'origin', "HEAD:refs/heads/$developmentBranch")
    $localCheckpoint = & git rev-parse HEAD
    if ($LASTEXITCODE -ne 0) { throw 'The local checkpoint could not be read.' }
    $remoteCheckpoint = & git ls-remote --exit-code origin "refs/heads/$developmentBranch"
    if ($LASTEXITCODE -ne 0 -or -not $remoteCheckpoint -or ($remoteCheckpoint -split '\s+')[0] -ne $localCheckpoint) { throw 'The pushed remote checkpoint did not verify.' }
    Write-Host "Verified synchronized development checkpoint: $localCheckpoint"
} finally { Pop-Location }
