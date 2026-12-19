Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$output = Join-Path (Split-Path -Parent $PSScriptRoot) 'build'

# 直接使用网页 BrandMark 的九宫比例，避免把不同尺寸的二进制资源放进仓库。
function New-QmdjMark([int]$size) {
    $image = [Drawing.Bitmap]::new($size, $size)
    $g = [Drawing.Graphics]::FromImage($image)
    $g.SmoothingMode = 'AntiAlias'
    $g.ScaleTransform($size / 32.0, $size / 32.0)
    $background = [Drawing.Drawing2D.GraphicsPath]::new()
    $brush = [Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml('#c96442'))
    try {
        $background.AddArc(0, 0, 18, 18, 180, 90)
        $background.AddArc(14, 0, 18, 18, 270, 90)
        $background.AddArc(14, 14, 18, 18, 0, 90)
        $background.AddArc(0, 14, 18, 18, 90, 90)
        $g.FillPath($brush, $background)
        foreach ($i in 0..2) {
            foreach ($j in 0..2) {
                $alpha = @(255, 209, 140)[([Math]::Abs(1-$i) + [Math]::Abs(1-$j))]
                $brush.Color = [Drawing.Color]::FromArgb($alpha, 250, 249, 245)
                $g.FillRectangle($brush, [single](7+6.75*$i), [single](7+6.75*$j), [single]4.5, [single]4.5)
            }
        }
    }
    finally {
        $brush.Dispose()
        $background.Dispose()
        $g.Dispose()
    }
    return $image
}

$sizes = @(16, 24, 32, 48, 64, 128, 256)
$writer = [IO.BinaryWriter]::new([IO.File]::Create((Join-Path $output 'qmdj.ico')))
try {
    $writer.Write([uint16]0)
    $writer.Write([uint16]1)
    $writer.Write([uint16]$sizes.Count)
    $offset = 6 + 16 * $sizes.Count
    $frames = foreach ($size in $sizes) {
        $mark = New-QmdjMark $size
        $png = [IO.MemoryStream]::new()
        try {
            $mark.Save($png, [Drawing.Imaging.ImageFormat]::Png)
            $writer.Write([byte]($size % 256))
            $writer.Write([byte]($size % 256))
            $writer.Write([uint16]0)
            $writer.Write([uint16]1)
            $writer.Write([uint16]32)
            $writer.Write([uint32]$png.Length)
            $writer.Write([uint32]$offset)
            $offset += $png.Length
            ,$png.ToArray()
        }
        finally { $mark.Dispose(); $png.Dispose() }
    }
    foreach ($frame in $frames) { $writer.Write([byte[]]$frame) }
}
finally { $writer.Dispose() }

foreach ($large in @($true, $false)) {
    if ($large) { $name = 'wizard.bmp'; $w = 328; $h = 628; $side = 152 }
    else { $name = 'mark.bmp'; $w = 110; $h = 110; $side = 96 }
    $canvas = [Drawing.Bitmap]::new($w, $h, [Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $g = [Drawing.Graphics]::FromImage($canvas)
    $mark = New-QmdjMark $side
    try {
        $g.Clear([Drawing.Color]::White)
        if ($large) {
            $g.Clear([Drawing.ColorTranslator]::FromHtml('#f2efe6'))
            $pen = [Drawing.Pen]::new([Drawing.ColorTranslator]::FromHtml('#e3dacb'), 2)
            try {
                foreach ($diameter in @(228, 260, 360, 500)) {
                    $g.DrawEllipse($pen, ($w-$diameter)/2, ($h-$diameter)/2, $diameter, $diameter)
                }
            }
            finally { $pen.Dispose() }
        }
        $g.DrawImageUnscaled($mark, ($w-$side)/2, ($h-$side)/2)
        $canvas.Save((Join-Path $output $name), [Drawing.Imaging.ImageFormat]::Bmp)
    }
    finally { $mark.Dispose(); $g.Dispose(); $canvas.Dispose() }
}
