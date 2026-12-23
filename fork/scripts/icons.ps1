# Draws the Windows icons and installer images from the mark, over upstream's files in the
# same sizes. Windows PowerShell with System.Drawing, so the build needs no image library.
param(
    [Parameter(Mandatory)] [string] $Mark,
    [Parameter(Mandatory)] [string] $Background,
    [Parameter(Mandatory)] [string] $Folder
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$source = [System.Drawing.Image]::FromFile($Mark)
$plate = [System.Drawing.ColorTranslator]::FromHtml($Background)

# The mark centred on a canvas; $Share is its part of the shorter side.
function New-Canvas([int] $Width, [int] $Height, [double] $Share, [bool] $Rounded) {
    $bitmap = New-Object System.Drawing.Bitmap $Width, $Height, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.SmoothingMode = 'AntiAlias'
    $graphics.InterpolationMode = 'HighQualityBicubic'
    $graphics.PixelOffsetMode = 'HighQuality'
    if ($Rounded) {
        $d = [Math]::Max(2, [int]($Width * 0.36))
        $shape = New-Object System.Drawing.Drawing2D.GraphicsPath
        $shape.AddArc(0, 0, $d, $d, 180, 90)
        $shape.AddArc($Width - $d, 0, $d, $d, 270, 90)
        $shape.AddArc($Width - $d, $Height - $d, $d, $d, 0, 90)
        $shape.AddArc(0, $Height - $d, $d, $d, 90, 90)
        $shape.CloseFigure()
        $graphics.FillPath((New-Object System.Drawing.SolidBrush $plate), $shape)
    } else {
        $graphics.Clear($plate)
    }
    $side = [Math]::Min($Width, $Height) * $Share
    $graphics.DrawImage($source, [single](($Width - $side) / 2), [single](($Height - $side) / 2), [single]$side, [single]$side)
    $graphics.Dispose()
    return $bitmap
}

# One icon image: PNG for 256 pixels, a 32-bit DIB below it, which every icon reader accepts.
function Get-IconImage([int] $Size) {
    $bitmap = New-Canvas $Size $Size 0.78 $true
    $stream = New-Object System.IO.MemoryStream
    if ($Size -ge 256) {
        $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
        return , $stream.ToArray()
    }
    $writer = New-Object System.IO.BinaryWriter $stream
    foreach ($value in 40, $Size, ($Size * 2)) { $writer.Write([int32]$value) }
    $writer.Write([int16]1); $writer.Write([int16]32)
    foreach ($value in 1..6) { $writer.Write([int32]0) }
    for ($y = $Size - 1; $y -ge 0; $y--) {
        for ($x = 0; $x -lt $Size; $x++) { $writer.Write([int32]$bitmap.GetPixel($x, $y).ToArgb()) }
    }
    # The transparency mask is empty: the alpha channel already carries it.
    $writer.Write((New-Object byte[] ([int]([Math]::Ceiling($Size / 32) * 4 * $Size))))
    return , $stream.ToArray()
}

function Write-Icon([string] $File) {
    $sizes = 16, 24, 32, 48, 64, 128, 256
    $images = $sizes | ForEach-Object { , (Get-IconImage $_) }
    $stream = New-Object System.IO.MemoryStream
    $writer = New-Object System.IO.BinaryWriter $stream
    foreach ($value in 0, 1, $sizes.Count) { $writer.Write([int16]$value) }
    $offset = 6 + 16 * $sizes.Count
    for ($i = 0; $i -lt $sizes.Count; $i++) {
        $side = [byte]($sizes[$i] % 256)
        $writer.Write($side); $writer.Write($side); $writer.Write([int16]0)
        $writer.Write([int16]1); $writer.Write([int16]32)
        $writer.Write([int32]$images[$i].Length); $writer.Write([int32]$offset)
        $offset += $images[$i].Length
    }
    foreach ($image in $images) { $writer.Write([byte[]]$image) }
    [System.IO.File]::WriteAllBytes($File, $stream.ToArray())
}

foreach ($name in 'code.ico', 'sessions.ico') { Write-Icon (Get-Item (Join-Path $Folder $name)).FullName }

$images = @(Get-ChildItem $Folder -Filter 'inno-*.bmp') + @(Get-ChildItem $Folder -Filter 'code_*x*.png')
if ($images.Count -lt 16) { throw "Upstream has fewer installer images than expected: $($images.Count)" }
foreach ($file in $images) {
    $old = [System.Drawing.Image]::FromFile($file.FullName)
    $width = $old.Width; $height = $old.Height
    $old.Dispose()
    $canvas = New-Canvas $width $height 0.7 $false
    if ($file.Extension -eq '.png') {
        $canvas.Save($file.FullName, [System.Drawing.Imaging.ImageFormat]::Png)
    } else {
        $flat = $canvas.Clone((New-Object System.Drawing.Rectangle 0, 0, $width, $height), [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
        $flat.Save($file.FullName, [System.Drawing.Imaging.ImageFormat]::Bmp)
    }
}
Write-Output "Wrote 2 icons and $($images.Count) images to $Folder"
