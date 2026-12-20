param(
  [string]$DataDir = ""
)

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ExtDir = Resolve-Path (Join-Path $ScriptDir "..")
if (-not (Test-Path (Join-Path $ExtDir "manifest.json")) -and (Test-Path (Join-Path $ExtDir "dist\manifest.json"))) {
  $ExtDir = Resolve-Path (Join-Path $ExtDir "dist")
}

$PyHost = Join-Path $ScriptDir "redclipper.py"
if (-not (Test-Path $PyHost)) {
  $PyHost = Join-Path (Split-Path -Parent $ExtDir) "cli\redclipper.py"
}

$ArgsList = @($PyHost, "install-host", "--extension-dir", "$ExtDir", "--install-skill")
if ($DataDir) {
  $ArgsList += @("--data-dir", $DataDir)
}

$env:PYTHONPATH = ""
python @ArgsList
Write-Host ""
Write-Host "已完成 RedClipper 本机桥接、CLI、SQLite 数据库与 Agent Skill 注册。"
Write-Host "打开 chrome://extensions -> 开启开发者模式 -> 加载已解压的扩展程序 -> 选择：$ExtDir"
