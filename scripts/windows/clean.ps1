. (Join-Path $PSScriptRoot '_common.ps1')
$projectRoot = Get-UgnRoot
$rootPrefix = $projectRoot.TrimEnd([char[]]@([char]92, [char]47)) + [System.IO.Path]::DirectorySeparatorChar
# Only generated outputs listed here can be removed. Source, runtime sessions,
# environment files, dependency trees, inspected upstream source and backups stay untouched.
$generatedOutputs = @('dist', 'coverage', 'playwright-report', 'test-results')
foreach ($outputName in $generatedOutputs) {
    $target = [System.IO.Path]::GetFullPath((Join-Path $projectRoot $outputName))
    if (-not $target.StartsWith($rootPrefix, [System.StringComparison]::OrdinalIgnoreCase) -or $target.Equals($projectRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw 'A generated output resolved outside the project. Cleanup stopped.'
    }
    if (-not (Test-Path -LiteralPath $target)) { continue }
    $pendingDirectories = New-Object 'System.Collections.Generic.Stack[string]'
    $pendingDirectories.Push($target)
    while ($pendingDirectories.Count -gt 0) {
        $currentDirectory = $pendingDirectories.Pop()
        $currentItem = Get-Item -LiteralPath $currentDirectory -Force
        if (($currentItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Cleanup refuses symlinks and junctions. Inspect the generated output manually.' }
        if ($currentItem.PSIsContainer) {
            foreach ($child in Get-ChildItem -LiteralPath $currentDirectory -Force) {
                if (($child.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Cleanup refuses nested symlinks and junctions. No target is followed.' }
                if ($child.PSIsContainer) { $pendingDirectories.Push($child.FullName) }
            }
        }
    }
    Remove-Item -LiteralPath $target -Recurse -Force
    Write-Host "Removed generated output: $outputName"
}
