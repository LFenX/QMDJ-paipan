Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$output = Join-Path (Split-Path -Parent $PSScriptRoot) 'build'

$logo = Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'assets\qmdj.png'

function New-QmdjMark([int]$size) {
    $source = [Drawing.Image]::FromFile($logo)
    $image = [Drawing.Bitmap]::new($size, $size)
    $g = [Drawing.Graphics]::FromImage($image)
    try {
        $g.InterpolationMode = 'HighQualityBicubic'
        $g.PixelOffsetMode = 'HighQuality'
        $g.DrawImage($source, 0, 0, $size, $size)
    }
    finally { $g.Dispose(); $source.Dispose() }
    return $image
}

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
