$ErrorActionPreference = 'Stop'
$script = Join-Path $PSScriptRoot 'release-notes.ps1'
$sample = "# 更新记录`r`n## 0.2.01`r`n其他内容`r`n## 0.2.0`r`n`r`n### 更新`r`n说明`r`n## 0.1.0`r`n上一版"
if ((& $script -Tag 'v0.2.0' -Markdown $sample) -cne "### 更新`r`n说明") {
    throw '发布说明未按版本准确提取。'
}
foreach ($invalid in @("## 0.2.01`n其他内容", "## 0.2.0`n `n## 0.1.0`n上一版", "## 0.2.0`n甲`n## 0.2.0`n乙")) {
    try {
        $null = & $script -Tag 'v0.2.0' -Markdown $invalid
    } catch {
        if ($_.Exception.Message -notlike 'CHANGELOG.md*') { throw }
        continue
    }
    throw '发布说明缺失、空白或重复时应当停止发布。'
}
