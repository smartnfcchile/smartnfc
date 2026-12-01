param([Parameter(Mandatory)][switch]$ConsultaManual)
$ErrorActionPreference = 'Stop'
if (Test-Path Env:NODE_DEBUG) { throw 'Quita NODE_DEBUG de esta sesión antes de consultar.' }
if (!$ConsultaManual) { throw 'Confirma la consulta manual antes de continuar.' }
foreach ($name in 'SMARTNFC_DMC_USER','SMARTNFC_DMC_TOKEN') {
  if (Test-Path "Env:$name") { throw 'Usa una sesión sin credenciales DMC heredadas.' }
}
$user = Read-Host 'Usuario DMC' -AsSecureString
$token = Read-Host 'Token DMC' -AsSecureString
try {
  $env:SMARTNFC_DMC_USER = [System.Net.NetworkCredential]::new('', $user).Password
  $env:SMARTNFC_DMC_TOKEN = [System.Net.NetworkCredential]::new('', $token).Password
  node --import tsx scripts/dmc-uv-refresh.ts --live
  if ($LASTEXITCODE -ne 0) { throw 'La consulta manual no se completó.' }
} finally {
  Remove-Item Env:SMARTNFC_DMC_USER,Env:SMARTNFC_DMC_TOKEN -ErrorAction SilentlyContinue
  $user.Dispose()
  $token.Dispose()
}
