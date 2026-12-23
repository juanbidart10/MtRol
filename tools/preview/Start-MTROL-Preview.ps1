<#
  MTROL - DEVELOPMENT PREVIEW
  Inicia una instancia de Foundry VTT 14 aislada con el sistema de esta rama.

  Uso:
    Start-MTROL-Preview.ps1            Inicia la Preview y abre el navegador.
    Start-MTROL-Preview.ps1 -Update    Trae la ultima version de preview/v1.4.5 y despues inicia.

  Solo escribe dentro de -Root. No toca otros DataPath ni mundos.
  Archivo en ASCII a proposito: Windows PowerShell 5.1 lee mal UTF-8 sin BOM.
#>
[CmdletBinding()]
param(
  [string]$Root = "C:\FoundryRuntime\MtRolPreview",
  [int]$Port = 30002,
  [string]$FoundryApp = "C:\Program Files\Foundry Virtual Tabletop\resources\app",
  [string]$LicenseFrom = "",
  [switch]$Update,
  [switch]$NoBrowser
)
Set-StrictMode -Version 2.0
$ErrorActionPreference = "Stop"

$Branch = "preview/v1.4.5"
$WorldId = "mtrol-dev-preview"
$Url = "http://localhost:$Port"
$Repo = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$DataPath = Join-Path $Root "data"
$ConfigDir = Join-Path $DataPath "Config"
$SystemDir = Join-Path $DataPath "Data\systems\mtrol"
$WorldDir = Join-Path $DataPath "Data\worlds\$WorldId"
$FoundryMain = Join-Path $FoundryApp "main.js"

function Write-Utf8([string]$Path, [string]$Text) {
  [IO.File]::WriteAllText($Path, $Text, (New-Object Text.UTF8Encoding($false)))
}
function Read-Json([string]$Path) {
  [IO.File]::ReadAllText($Path, [Text.Encoding]::UTF8) | ConvertFrom-Json
}
# git escribe avisos por stderr: con "Stop" PowerShell 5.1 los trataria como errores.
function Invoke-Git([string[]]$Arguments) {
  $previous = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try { $output = & git -C $Repo -c core.autocrlf=false @Arguments 2>&1 | ForEach-Object { "$_" } } finally { $ErrorActionPreference = $previous }
  if ($LASTEXITCODE -ne 0) { throw "git $($Arguments -join ' ') fallo: $($output -join ' ')" }
  return $output
}

# --- Comprobaciones: nada se escribe antes de este bloque ---
if ($Port -in 30000, 30001) { throw "El puerto $Port es de otra instancia. Usa 30002 u otro libre." }
foreach ($command in "node", "git") {
  if (-not (Get-Command $command -ErrorAction SilentlyContinue)) { throw "Falta $command en el PATH." }
}
if (-not (Test-Path -LiteralPath $FoundryMain)) { throw "No encuentro Foundry en $FoundryApp. Pasa la ruta con -FoundryApp." }
$release = (Read-Json (Join-Path $FoundryApp "package.json")).release
if ($release.generation -ne 14) { throw "La Preview necesita Foundry 14 y esta instalacion es $($release.generation)." }

$listener = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
if ($listener.Count) {
  $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener[0].OwningProcess)"
  if ($owner -and "$($owner.CommandLine)".Contains("--dataPath=$DataPath")) {
    Write-Host "La Preview ya esta corriendo en $Url." -ForegroundColor Yellow
    Write-Host "Para aplicar una actualizacion, cerra su ventana con Ctrl+C y volve a ejecutar este script."
    if (-not $NoBrowser) { Start-Process $Url }
    exit 0
  }
  throw "El puerto $Port esta ocupado por otro proceso (PID $($listener[0].OwningProcess)). Proba con -Port 30003."
}

# --- Version ---
if ($Update) {
  if (Invoke-Git @("status", "--porcelain")) { throw "Hay cambios locales en $Repo. No actualizo para no perderlos." }
  Invoke-Git @("fetch", "origin", "+refs/heads/${Branch}:refs/remotes/origin/$Branch") | Out-Null
  Invoke-Git @("checkout", "--detach", "origin/$Branch") | Out-Null
  # Este proceso ya leyo el script anterior: sigue con el recien traido.
  $next = @{ Root = $Root; Port = $Port; FoundryApp = $FoundryApp; LicenseFrom = $LicenseFrom; NoBrowser = $NoBrowser }
  & $PSCommandPath @next
  exit 0
}
$sha = "$(Invoke-Git @('rev-parse', 'HEAD'))".Trim()

# --- Carpeta de datos propia ---
foreach ($dir in $ConfigDir, $SystemDir, $WorldDir) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }

$options = Join-Path $ConfigDir "options.json"
if (-not (Test-Path -LiteralPath $options)) {
  Write-Utf8 $options (@{ port = $Port; upnp = $false; language = "en.core"; telemetry = $false } | ConvertTo-Json)
}
$license = Join-Path $ConfigDir "license.json"
if ($LicenseFrom -and -not (Test-Path -LiteralPath $license)) { Copy-Item -LiteralPath $LicenseFrom -Destination $license }
if (-not (Test-Path -LiteralPath $license)) {
  Write-Host "Primer arranque: Foundry va a pedir tu licencia en el navegador." -ForegroundColor Yellow
}

# --- Sistema: copia exacta de lo que se empaqueta, desde esta rama ---
$include = (Read-Json (Join-Path $Repo "tools\release\package-manifest.json")).include
foreach ($entry in $include) {
  $source = Join-Path $Repo $entry.TrimEnd("/")
  if (-not (Test-Path -LiteralPath $source)) { continue }
  if ($entry.EndsWith("/")) {
    & robocopy $source (Join-Path $SystemDir $entry.TrimEnd("/")) /MIR /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "No pude copiar $entry (robocopy $LASTEXITCODE)." }
  } else {
    Copy-Item -LiteralPath $source -Destination (Join-Path $SystemDir $entry) -Force
  }
}
# Solo en la copia: titulo visible y sin URLs, para que Foundry no ofrezca "actualizar" a la version publicada.
$systemJson = Join-Path $SystemDir "system.json"
$manifest = Read-Json $systemJson
$systemVersion = $manifest.version
$manifest.title = "MtRol - DEVELOPMENT PREVIEW"
$manifest.PSObject.Properties.Remove("manifest")
$manifest.PSObject.Properties.Remove("download")
Write-Utf8 $systemJson ($manifest | ConvertTo-Json -Depth 20)

# --- Mundo: world.json se crea una sola vez; las pruebas que hagas se conservan ---
foreach ($file in "dev-preview.mjs", "dev-preview.css") {
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot "world\$file") -Destination $WorldDir -Force
}
Write-Utf8 (Join-Path $WorldDir "dev-preview-build.json") (@{ sha = $sha; branch = $Branch } | ConvertTo-Json)
$worldJson = Join-Path $WorldDir "world.json"
if (-not (Test-Path -LiteralPath $worldJson)) {
  $world = Read-Json (Join-Path $PSScriptRoot "world\world.json")
  $world.coreVersion = "$($release.generation).$($release.build)"
  $world.systemVersion = $systemVersion
  Write-Utf8 $worldJson ($world | ConvertTo-Json -Depth 20)
}

# --- Arranque ---
Write-Host ""
Write-Host "  MTROL - DEVELOPMENT PREVIEW" -ForegroundColor DarkYellow
Write-Host "  Version  $($sha.Substring(0, 7))  ($Branch)"
Write-Host "  Datos    $DataPath"
Write-Host "  URL      $Url"
Write-Host ""
$node = (Get-Command node).Source
$localOnly = Join-Path $PSScriptRoot "localhost-only.cjs"
$arguments = "--require `"$localOnly`" `"$FoundryMain`" `"--dataPath=$DataPath`" --port=$Port --world=$WorldId --noupnp --noupdate"
$process = Start-Process -FilePath $node -ArgumentList $arguments -WorkingDirectory $FoundryApp -PassThru
$deadline = (Get-Date).AddSeconds(120)
while ($true) {
  if ($process.HasExited) { throw "Foundry se cerro al arrancar. Mira los registros en $DataPath\Logs." }
  try {
    Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 5 | Out-Null
    break
  } catch {
    if ((Get-Date) -gt $deadline) { throw "Foundry no respondio en 2 minutos. Mira los registros en $DataPath\Logs." }
    Start-Sleep -Milliseconds 700
  }
}
Write-Host "Lista. Entra como Gamemaster, sin clave. Para apagarla: Ctrl+C en la ventana de Foundry." -ForegroundColor Green
if (-not $NoBrowser) { Start-Process $Url }
