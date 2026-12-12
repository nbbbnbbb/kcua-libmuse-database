$ErrorActionPreference = 'Stop'
$credentialPath = Join-Path ([System.IO.Path]::GetPathRoot($PSScriptRoot)) 'kcua-local-credentials\visit-settings-admin.dpapi'
if (-not (Test-Path -LiteralPath $credentialPath -PathType Leaf)) {
    throw 'This Windows account needs a local credential for visitor administration.'
}

$encryptedCredential = (Get-Content -LiteralPath $credentialPath -Raw).Trim()
$secureCredential = ConvertTo-SecureString $encryptedCredential
$credential = [System.Net.NetworkCredential]::new('', $secureCredential)
$headers = @{
    Origin = 'https://nbbbnbbb.github.io'
    Authorization = 'Bearer ' + $credential.Password
}
$launch = Invoke-RestMethod -Method Post -Headers $headers -MaximumRedirection 0 -TimeoutSec 15 `
    -Uri 'https://kcua-libmuse-catalog.vercel.app/api/visit-settings'
if ($launch.launchToken -notmatch '^visit-launch-v1\.\d{1,12}\.[A-Za-z0-9_-]{43}$') {
    throw 'The visitor settings service did not return a valid launch token.'
}

$adminPage = 'https://nbbbnbbb.github.io/kcua-libmuse-database/visit-admin.html#launch=' + $launch.launchToken
Start-Process $adminPage
