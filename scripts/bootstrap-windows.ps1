param([string]$Root = (Split-Path -Parent $PSScriptRoot), [switch]$PrepareOnly, [switch]$SkipGit, [switch]$CheckOnly, [switch]$UpdateOnly)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Root = [IO.Path]::GetFullPath($Root)
$runtimeRoot = Join-Path $Root '.runtime'
function Find-ExistingInstallation {
    $python = Join-Path $Root 'backend\.venv\Scripts\python.exe'
    $cli = Join-Path $Root 'node_modules\vinext\dist\cli.js'
    if (-not (Test-Path -LiteralPath $python) -or (-not $UpdateOnly -and -not (Test-Path -LiteralPath $cli))) { return $null }
    $nodes = @()
    $command = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($command) { $nodes += $command.Source }
    $nodes += Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe'
    foreach ($node in $nodes) {
        if (-not (Test-Path -LiteralPath $node)) { continue }
        try {
            & $node -e 'const [a,b]=process.versions.node.split(String.fromCharCode(46)).map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)' 2>$null
            if ($LASTEXITCODE -ne 0) { continue }
            & $python -c 'import fastapi, uvicorn, pydantic' 2>$null
            if ($LASTEXITCODE -eq 0) { return @{ Node = $node; Python = $python } }
        } catch { continue }
    }
    return $null
}
function Assert-RuntimePath([string]$Path) {
    $resolved = [IO.Path]::GetFullPath($Path)
    $prefix = [IO.Path]::GetFullPath($runtimeRoot).TrimEnd('\') + '\'
    if (-not $resolved.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid runtime path.' }
    return $resolved
}
function File-Hash([string]$Path, [string]$Algorithm) {
    $stream = [IO.File]::OpenRead($Path)
    $hasher = [Security.Cryptography.HashAlgorithm]::Create($Algorithm)
    try { return ([BitConverter]::ToString($hasher.ComputeHash($stream))).Replace('-', '').ToLowerInvariant() }
    finally { $stream.Dispose(); $hasher.Dispose() }
}
function Get-Archive([object]$Runtime) {
    $cache = Join-Path $runtimeRoot 'downloads'
    New-Item -ItemType Directory -Force -Path $cache | Out-Null
    $extension = if ($Runtime.archive -eq 'zip') { '.zip' } else { '.tar.gz' }
    $archive = Assert-RuntimePath (Join-Path $cache ($Runtime.directory + $extension))
    if (Test-Path -LiteralPath $archive) {
        if ((File-Hash $archive $Runtime.hashAlgorithm) -eq $Runtime.hash) { return $archive }
        Remove-Item -LiteralPath $archive -Force
    }
    Write-Host ('Downloading ' + $Runtime.name + ' ...')
    $partial = Assert-RuntimePath ($archive + '.partial')
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -UseBasicParsing -Uri $Runtime.url -OutFile $partial -TimeoutSec 600
    $actual = File-Hash $partial $Runtime.hashAlgorithm
    if ($actual -ne $Runtime.hash) {
        Remove-Item -LiteralPath $partial -Force
        throw ('Download verification failed for ' + $Runtime.name + '. Please retry.')
    }
    Move-Item -LiteralPath $partial -Destination $archive
    return $archive
}
try {
    $existing = Find-ExistingInstallation
    if ($CheckOnly) {
        @{ existingInstallationReady = ($null -ne $existing); downloadsStarted = $false } | ConvertTo-Json -Compress
        exit 0
    }
    # Keep a working developer installation on its existing tools. Release
    # builders deliberately prepare the bundled runtimes instead.
    if ($existing -and -not $PrepareOnly) {
        Write-Host 'Using the existing installation. No runtime downloads are needed.'
        $env:PATH = (Split-Path -Parent $existing.Node) + ';' + $env:PATH
        $env:OPTION_FINDER_PYTHON = $existing.Python
        $pnpmFallback = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\bin\fallback'
        if (Test-Path -LiteralPath (Join-Path $pnpmFallback 'pnpm.cmd')) { $env:PATH = $pnpmFallback + ';' + $env:PATH }
        $mode = if ($UpdateOnly) { '--update-only' } else { '--launch' }
        & $existing.Node (Join-Path $Root 'scripts\local-update-server.mjs') $mode
        if ($LASTEXITCODE -ne 0) {
            if ($UpdateOnly) { throw 'Update failed. Review the message above; local changes were preserved.' }
            throw 'The dashboard could not start. Check .option-finder-updater\service.log.'
        }
        exit 0
    }
    if (-not [Environment]::Is64BitOperatingSystem) { throw 'Option Finder needs 64-bit Windows 10 or 11.' }
    $manifest = Get-Content -LiteralPath (Join-Path $Root 'runtime-manifest.json') -Raw | ConvertFrom-Json
    New-Item -ItemType Directory -Force -Path $runtimeRoot | Out-Null
    Write-Host 'Option Finder - preparing your local app. No administrator access is needed.'
    foreach ($runtime in $manifest.runtimes) {
        $destination = Assert-RuntimePath (Join-Path $runtimeRoot $runtime.directory)
        $executable = Join-Path $destination $runtime.executable
        if (Test-Path -LiteralPath $executable) { continue }
        $archive = Get-Archive $runtime
        $stage = Assert-RuntimePath (Join-Path $runtimeRoot ('u-' + [Guid]::NewGuid().ToString('N').Substring(0, 8)))
        New-Item -ItemType Directory -Path $stage | Out-Null
        try {
            if ($runtime.archive -eq 'zip') {
                Add-Type -AssemblyName System.IO.Compression.FileSystem
                $zip = [IO.Compression.ZipFile]::OpenRead($archive)
                try {
                    foreach ($entry in $zip.Entries) {
                        $target = [IO.Path]::GetFullPath((Join-Path $stage $entry.FullName))
                        if (-not $target.StartsWith($stage + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Archive contains an invalid path.' }
                    }
                } finally { $zip.Dispose() }
                if ($runtime.key -eq 'node') {
                    # pnpm is supplied separately. Keep the executable and its
                    # notices, not npm's long documentation tree.
                    $zip = [IO.Compression.ZipFile]::OpenRead($archive)
                    try {
                        foreach ($name in @('node.exe', 'LICENSE', 'README.md', 'CHANGELOG.md')) {
                            $entry = $zip.GetEntry($runtime.archiveRoot + '/' + $name)
                            if ($null -eq $entry) { throw ('Node archive is missing ' + $name) }
                            $target = Join-Path (Join-Path $stage $runtime.archiveRoot) $name
                            [IO.Directory]::CreateDirectory((Split-Path -Parent $target)) | Out-Null
                            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $target, $false)
                        }
                    } finally { $zip.Dispose() }
                } else { [IO.Compression.ZipFile]::ExtractToDirectory($archive, $stage) }
            } else {
                $tar = Join-Path $env:SystemRoot 'System32\tar.exe'
                if (-not (Test-Path -LiteralPath $tar)) { throw 'Windows tar.exe was not found. Use an up-to-date Windows 10 or Windows 11.' }
                $entries = & $tar -tf $archive
                if ($LASTEXITCODE -ne 0) { throw 'Could not inspect the runtime archive.' }
                foreach ($entry in $entries) {
                    if ($entry -match '(^[/\\]|(^|[/\\])\.\.([/\\]|$)|:)') { throw 'Archive contains an invalid path.' }
                }
                & $tar -xf $archive -C $stage
                if ($LASTEXITCODE -ne 0) { throw 'Could not unpack the runtime archive.' }
            }
            $source = Assert-RuntimePath (Join-Path $stage $runtime.archiveRoot)
            if (-not (Test-Path -LiteralPath (Join-Path $source $runtime.executable))) { throw ('Incomplete runtime archive: ' + $runtime.name) }
            if (Test-Path -LiteralPath $destination) {
                $old = Assert-RuntimePath ($destination + '.incomplete-' + [Guid]::NewGuid().ToString('N'))
                Move-Item -LiteralPath $destination -Destination $old
            }
            # Both source and destination were verified inside .runtime.
            Move-Item -LiteralPath $source -Destination $destination
        } finally {
            if (Test-Path -LiteralPath $stage) {
                $safeStage = Assert-RuntimePath $stage
                Remove-Item -LiteralPath $safeStage -Recurse -Force
            }
        }
    }
    $nodeRuntime = $manifest.runtimes | Where-Object { $_.key -eq 'node' }
    $node = Join-Path (Join-Path $runtimeRoot $nodeRuntime.directory) $nodeRuntime.executable
    # Recovery updates must work even when the current UI cannot typecheck
    # or its libraries are missing. Fetch and repair before preparing the UI.
    if ($UpdateOnly) {
        & $node (Join-Path $Root 'scripts\local-update-server.mjs') --update-only
        if ($LASTEXITCODE -ne 0) { throw 'Update failed. Your local files were kept; review the message above.' }
        exit 0
    }
    $arguments = @((Join-Path $Root 'scripts\prepare-local.mjs'))
    if ($SkipGit) { $arguments += '--skip-git' }
    & $node @arguments
    if ($LASTEXITCODE -ne 0) { throw 'App preparation failed. Check the message above and try Start.cmd again.' }
    if (-not $PrepareOnly) {
        & $node (Join-Path $Root 'scripts\local-update-server.mjs') --launch
        if ($LASTEXITCODE -ne 0) { throw 'The dashboard could not start. Check .option-finder-updater\service.log.' }
    }
    exit 0
} catch {
    Write-Host ('ERROR: ' + $_.Exception.Message) -ForegroundColor Red
    Write-Host 'Keep this window open or save the message before retrying.'
    exit 1
}
