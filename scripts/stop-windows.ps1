$ErrorActionPreference = 'Stop'
$appRoot = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$manifest = Get-Content -LiteralPath (Join-Path $appRoot 'runtime-manifest.json') -Raw | ConvertFrom-Json
$runtime = $manifest.runtimes | Where-Object { $_.key -eq 'node' }
$runtimeRoot = [IO.Path]::GetFullPath((Join-Path $appRoot '.runtime'))
$nodePath = [IO.Path]::GetFullPath((Join-Path (Join-Path $runtimeRoot $runtime.directory) $runtime.executable))
if (-not $nodePath.StartsWith($runtimeRoot.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid runtime path.' }
if (-not (Test-Path -LiteralPath $nodePath)) { $nodePath = (Get-Command node.exe -ErrorAction Stop).Source }
& $nodePath (Join-Path $appRoot 'scripts/local-update-server.mjs') --stop
exit $LASTEXITCODE
