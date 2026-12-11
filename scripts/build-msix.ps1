param(
  [switch]$SkipBuild,
  [switch]$TestSign
)

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$storeDir = Join-Path $repoRoot "store"
$assetsDir = Join-Path $storeDir "Assets"
$buildDir = Join-Path $storeDir "build\x64"
$distDir = Join-Path $storeDir "dist"
$version = "0.1.0.0"
$msixPath = Join-Path $distDir "OnePassVault_${version}_x64.msix"

function Find-WinSdkTool {
  param([string]$ToolName)
  $kitsRoot = "C:\Program Files (x86)\Windows Kits\10\bin"
  if (Test-Path $kitsRoot) {
    $candidates = Get-ChildItem -Path $kitsRoot -Directory |
      Sort-Object Name -Descending |
      ForEach-Object { Join-Path $_.FullName "x64\$ToolName" } |
      Where-Object { Test-Path $_ }
    if ($candidates.Count -gt 0) {
      return $candidates[0]
    }
  }
  $cmd = Get-Command $ToolName -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  throw "Could not find $ToolName in Windows SDK."
}

$makeappx = Find-WinSdkTool "makeappx.exe"
$makepri = Find-WinSdkTool "makepri.exe"

if (-not $SkipBuild) {
  Write-Host "Building OnePass.exe release binary via cargo tauri build --no-bundle..."
  Push-Location $repoRoot
  try {
    cargo tauri build --no-bundle
    if ($LASTEXITCODE -ne 0) {
      throw "cargo tauri build --no-bundle failed with exit code $LASTEXITCODE"
    }
  } finally {
    Pop-Location
  }
}

$exePath = Join-Path $repoRoot "src-tauri\target\release\OnePass.exe"
if (-not (Test-Path $exePath)) {
  throw "Expected release binary not found at $exePath"
}

if (Test-Path $buildDir) {
  Remove-Item -Path $buildDir -Recurse -Force
}
New-Item -ItemType Directory -Path (Join-Path $buildDir "Assets") -Force | Out-Null
New-Item -ItemType Directory -Path $distDir -Force | Out-Null

Copy-Item -Path $exePath -Destination (Join-Path $buildDir "OnePass.exe") -Force
Copy-Item -Path (Join-Path $storeDir "AppxManifest.xml") -Destination (Join-Path $buildDir "AppxManifest.xml") -Force
Copy-Item -Path (Join-Path $assetsDir "*") -Destination (Join-Path $buildDir "Assets") -Force

$priconfig = Join-Path $storeDir "build\priconfig.xml"
& $makepri createconfig /cf $priconfig /dq en-US /o | Out-Null
if ($LASTEXITCODE -ne 0) { throw "makepri createconfig failed" }

# Keep all resource qualifiers unified inside a single resources.pri for single-MSIX Store upload
[xml]$priXml = Get-Content -Path $priconfig
if ($priXml.resources.packaging) {
  $null = $priXml.resources.RemoveChild($priXml.resources.packaging)
  $priXml.Save($priconfig)
}

& $makepri new /pr $buildDir /cf $priconfig /mn (Join-Path $buildDir "AppxManifest.xml") /of (Join-Path $buildDir "resources.pri") /o
if ($LASTEXITCODE -ne 0) { throw "makepri new failed" }

if (Test-Path $msixPath) {
  Remove-Item -Path $msixPath -Force
}

& $makeappx pack /d $buildDir /p $msixPath /o
if ($LASTEXITCODE -ne 0) { throw "makeappx pack failed" }

Write-Host "Created unsigned Store-ready MSIX: $msixPath"

if ($TestSign) {
  $signtool = Find-WinSdkTool "signtool.exe"
  $certSubject = "CN=C317B83F-7E9F-44EB-A61B-97E11B650B0E"
  $cert = Get-ChildItem Cert:\CurrentUser\My | Where-Object { $_.Subject -eq $certSubject } | Select-Object -First 1
  if (-not $cert) {
    $cert = New-SelfSignedCertificate -Type Custom -Subject $certSubject -KeyUsage DigitalSignature -FriendlyName "OnePass Vault Dev Test" -CertStoreLocation "Cert:\CurrentUser\My" -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3", "2.5.29.19={text}")
  }
  $testMsix = Join-Path $distDir "OnePassVault_${version}_x64-test-signed.msix"
  Copy-Item -Path $msixPath -Destination $testMsix -Force
  & $signtool sign /fd SHA256 /sha1 $cert.Thumbprint $testMsix
  if ($LASTEXITCODE -ne 0) { throw "signtool failed" }
  Write-Host "Created locally test-signed MSIX for sideloading: $testMsix"
}
