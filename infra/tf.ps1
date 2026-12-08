# Runs terraform with AWS credentials from ../.env and a GitHub token from the gh CLI.
# Usage: ./tf.ps1 init | plan | apply | destroy ...
$envFile = Join-Path $PSScriptRoot "..\.env"
Get-Content $envFile | ForEach-Object {
    if ($_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$') {
        [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2].Trim('"', "'"), "Process")
    }
}
if (-not $env:TF_VAR_github_access_token) {
    $env:TF_VAR_github_access_token = (gh auth token)
}
Push-Location $PSScriptRoot
try { terraform @args } finally { Pop-Location }
