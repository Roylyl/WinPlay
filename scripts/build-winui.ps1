$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$project = Join-Path $root 'native/WinUI/WinPlay.Desktop.csproj'
$build = [IO.Path]::GetFullPath((Join-Path $root 'build'))
$target = Join-Path $build 'desktop'
$dotnet = (Get-Command 'dotnet.exe' -ErrorAction Stop).Source
# Publishing into an older self-contained build leaves removed runtime DLLs behind.
# Only clean the generated WinUI output, never a linked directory or another build.
if (Test-Path -LiteralPath $target) {
    $folder = Get-Item -LiteralPath $target -Force
    if (!$folder.PSIsContainer -or $folder.FullName -ne $target -or
        ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        ($folder.Parent.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Unexpected WinUI output directory: $target"
    }
    Remove-Item -LiteralPath $target -Recurse -Force
}
& $dotnet publish $project -c Release -r win-x64 -o $target --self-contained true --nologo
if ($LASTEXITCODE -ne 0) { throw 'WinUI 3 publish failed' }
foreach ($file in @('App.xbf','WinPlay.Desktop.pri','WinPlay.Desktop.exe','Microsoft.ui.xaml.dll','Microsoft.WinUI.dll','WinRT.Runtime.dll','DWriteCore.dll','Microsoft.Web.WebView2.Core.Projection.dll','coreclr.dll')) {
    if (!(Test-Path -LiteralPath (Join-Path $target $file))) { throw "Missing WinUI resource: $file" }
}
