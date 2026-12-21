# Run from Windows PowerShell or PowerShell 7 on an x64 Windows machine.
[CmdletBinding()]
param([switch]$SideBySide)
$ErrorActionPreference = 'Stop'
$cache = Join-Path $PSScriptRoot '.build'
$release = Join-Path $PSScriptRoot 'release'
$appDir = Join-Path $release 'Pitchperfect'
if ($SideBySide) { $appDir = Join-Path $release 'Pitchperfect-1.3' }
New-Item -ItemType Directory -Force -Path $cache, $appDir | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem

function Get-BuildPackage($id, $version, $alias, $expectedHash) {
    $package = Join-Path $cache "$alias.nupkg"
    $root = Join-Path $cache "$id-$version"
    if (!(Test-Path -LiteralPath $package) -or
        (Get-FileHash -LiteralPath $package -Algorithm SHA256).Hash -ne $expectedHash) {
        $url = "https://api.nuget.org/v3-flatcontainer/$id/$version/$id.$version.nupkg"
        Invoke-WebRequest -Uri $url -OutFile $package -UseBasicParsing
    }
    if ((Get-FileHash -LiteralPath $package -Algorithm SHA256).Hash -ne $expectedHash) {
        throw "The downloaded $id package did not match its expected SHA-256."
    }
    if (!(Test-Path -LiteralPath $root)) {
        $stage = Join-Path $cache ([Guid]::NewGuid().ToString('N'))
        [IO.Compression.ZipFile]::ExtractToDirectory($package, $stage)
        $cachePath = (Resolve-Path -LiteralPath $cache).Path
        if ((Split-Path -Parent (Resolve-Path -LiteralPath $stage).Path) -ne $cachePath -or
            [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($root)) -ne $cachePath) {
            throw 'Package extraction must stay inside the build cache.'
        }
        Rename-Item -LiteralPath $stage -NewName ([IO.Path]::GetFileName($root))
    }
    return $root
}

$sdk = Get-BuildPackage 'microsoft.web.webview2' '1.0.4370.26' 'webview2' '1C0DACAC84B70109B3FD42F90C53A0BA942ABC3A87590D7A4E0CCD86E4A06CF4'
$wix = Get-BuildPackage 'wixtoolset.sdk' '4.0.6' 'wix-sdk' '029C37C6490A810F61BCD375DD661ACE04C328640A9DADAEF1E7149BC14FF0F6'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$core = Join-Path $sdk 'lib/net462/Microsoft.Web.WebView2.Core.dll'
$forms = Join-Path $sdk 'lib/net462/Microsoft.Web.WebView2.WinForms.dll'
$editorAssets = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../dist')).Path
& node (Join-Path $PSScriptRoot '../prepare-stems.mjs')
if ($LASTEXITCODE -ne 0) { throw 'The audio separation engine could not be prepared.' }
$compilerArgs = @(
    '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001',
    '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll',
    "/reference:$core", "/reference:$forms", "/out:$appDir/Pitchperfect.exe",
    "/win32manifest:$PSScriptRoot/app.manifest", "/win32icon:$PSScriptRoot/Pitchperfect.ico"
)
foreach ($asset in @('index.html','style.css','mark.svg','app.js','demo.js','dsp.js','recorder.js','capture-worklet.js','stems.js','stems-worker.js','stems-engine/apply.js','stems-engine/dsp.js','stems-engine/wav-utils.js','stems-engine/ort.wasm.min.mjs','stems-engine/ort-wasm-simd-threaded.mjs','stems-engine/ort-wasm-simd-threaded.wasm')) {
    $compilerArgs += "/resource:$editorAssets/$asset,Studio.$asset"
}
& $compiler @compilerArgs (Join-Path $PSScriptRoot 'Pitchperfect.cs')
if ($LASTEXITCODE -ne 0) { throw 'The desktop executable could not be compiled.' }
Copy-Item -LiteralPath $core, $forms, (Join-Path $sdk 'runtimes/win-x64/native/WebView2Loader.dll') -Destination $appDir -Force
Copy-Item -LiteralPath (Join-Path $sdk 'LICENSE.txt') -Destination (Join-Path $appDir 'WebView2-LICENSE.txt') -Force
Copy-Item -LiteralPath (Join-Path $sdk 'NOTICE.txt') -Destination (Join-Path $appDir 'WebView2-NOTICE.txt') -Force
foreach ($file in @('htdemucs.onnx','ORT-LICENSE.txt','ORT-NOTICES.txt')) {
    Copy-Item -LiteralPath (Join-Path $editorAssets "stems-engine/$file") -Destination $appDir -Force
}
Copy-Item -LiteralPath (Join-Path $editorAssets 'stems-engine/LICENSE.md') -Destination (Join-Path $appDir 'Demucs-LICENSE.md') -Force

Push-Location -LiteralPath $PSScriptRoot
try {
    & (Join-Path $wix 'tools/net472/x64/wix.exe') build 'Setup.wxs' -d "AppDir=$appDir" -arch x64 -intermediateFolder "$cache/wixobj" -pdbtype none -o "$release/Pitchperfect-Setup-x64.msi"
    if ($LASTEXITCODE -ne 0) { throw 'The Windows installer could not be built.' }
} finally { Pop-Location }
Write-Output "Desktop app: $appDir/Pitchperfect.exe"
Write-Output "Installer: $release/Pitchperfect-Setup-x64.msi"
