# Runs terraform with AWS credentials from ../.env and a GitHub token from the gh CLI.
# Usage: ./tf.ps1 init | plan | apply | destroy | output ...
# Commands that read the poller bundle (plan/apply/destroy/refresh/import)
# build ../poller first; init/validate/fmt/output skip the build.
$envFile = Join-Path $PSScriptRoot "..\.env"
Get-Content $envFile | ForEach-Object {
    if ($_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$') {
        [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2].Trim('"', "'"), "Process")
    }
}
if (-not $env:TF_VAR_github_access_token) {
    $env:TF_VAR_github_access_token = (gh auth token)
}

$needsBuild = @("plan", "apply", "destroy", "refresh", "import") -contains $args[0]
if ($needsBuild) {
    Push-Location (Join-Path $PSScriptRoot "..\poller")
    try {
        npm ci
        if ($LASTEXITCODE -ne 0) { throw "npm ci failed in poller/" }
        npm run build
        if ($LASTEXITCODE -ne 0) { throw "npm run build failed in poller/" }
    } finally { Pop-Location }
}

Push-Location $PSScriptRoot
try { terraform @args } finally { Pop-Location }
