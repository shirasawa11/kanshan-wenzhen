# 生成知乎 AI Works 的部署包
#
# 为什么需要它：AI Works 的部署方式是「上传完整项目工程包 .zip」，
# 由平台在云端做工程检测 → 依赖安装 → 构建 → 部署。
# 所以这个包必须是**能独立构建**的：源码 + lockfile + 预计算缓存，不含 node_modules。
#
# 用法：
#   .\deploy\make-package.ps1
#   .\deploy\make-package.ps1 -Nested        # 若平台要求 zip 里再套一层 kanshan-wenzhen/
#
# 白名单而非黑名单：宁可漏带（构建会报错，看得见），
# 也不能把 .env.local 或 node_modules 带进去（删不掉 / 撑爆包）。

param(
  [string]$Out = "kanshan-aiworks.zip",
  [switch]$Nested
)

$ErrorActionPreference = 'Stop'

# $PSScriptRoot = <repo>\deploy ，仓库根是它的上一级
$root = Split-Path -Parent $PSScriptRoot
$zipPath = if ([IO.Path]::IsPathRooted($Out)) { $Out } else { Join-Path $root $Out }

# ---- 必须进包的文件/目录（相对仓库根）----
$include = @(
  'package.json'
  'package-lock.json'      # 平台多半用 npm ci，没有 lockfile 会退化成 npm install
  'next.config.mjs'
  'tsconfig.json'
  'next-env.d.ts'
  'postcss.config.mjs'
  'tailwind.config.ts'
  'README.md'
  'src'
  'cases'                  # ★ 预计算缓存：漏了 L3 全落空，演示退化为真实调用
)
if (Test-Path (Join-Path $root 'public')) { $include += 'public' }

# ---- 自检：每条都必须存在 ----
$missing = @()
foreach ($item in $include) {
  if (-not (Test-Path (Join-Path $root $item))) { $missing += $item }
}
if ($missing.Count -gt 0) {
  throw "缺少必需文件，拒绝打包：$($missing -join ', ')"
}

# ---- 硬性排除：哪怕被上面某条目录带进来也剔除 ----
$deny = @('node_modules', '.next', '.cache', '.git', '.env.local', '.env', '.box-agent', '.box-agent-scratch')

$stage = Join-Path $root ".cache\package-stage"
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
$stageRoot = if ($Nested) { Join-Path $stage 'kanshan-wenzhen' } else { $stage }
New-Item -ItemType Directory -Path $stageRoot -Force | Out-Null

foreach ($item in $include) {
  $src = Join-Path $root $item
  $dst = Join-Path $stageRoot $item
  if ((Get-Item $src).PSIsContainer) {
    # 目录：递归拷贝后再删掉被禁的子项
    Copy-Item $src $dst -Recurse -Force
  } else {
    Copy-Item $src $dst -Force
  }
}

# 递归清理被禁项（cases/ 里不会有，但 src/ 下若有人误放 .env.local 要兜住）
foreach ($d in $deny) {
  Get-ChildItem $stageRoot -Recurse -Force -Filter $d -ErrorAction SilentlyContinue |
    ForEach-Object { Remove-Item $_.FullName -Recurse -Force }
}

# ---- 打包 ----
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
Compress-Archive -Path (Join-Path $stageRoot '*') -DestinationPath $zipPath -CompressionLevel Optimal

# ---- 校验：解回来数一遍 ----
$verifyDir = Join-Path $root '.cache\package-verify'
if (Test-Path $verifyDir) { Remove-Item $verifyDir -Recurse -Force }
Expand-Archive -Path $zipPath -DestinationPath $verifyDir -Force

$files = Get-ChildItem $verifyDir -Recurse -File
$sizeMB = [math]::Round((Get-Item $zipPath).Length / 1MB, 2)
$precomputed = (Get-ChildItem (Join-Path $verifyDir 'cases\precomputed') -File -ErrorAction SilentlyContinue | Measure-Object).Count
$hasPkg = Test-Path (Join-Path $verifyDir 'package.json')
$leaked = @()
foreach ($d in $deny) {
  $hit = Get-ChildItem $verifyDir -Recurse -Force -Filter $d -ErrorAction SilentlyContinue
  if ($hit) { $leaked += $d }
}

Write-Host ""
Write-Host "包路径   : $zipPath"
Write-Host "体积     : $sizeMB MB"
Write-Host "文件数   : $($files.Count)"
Write-Host "根有pkg  : $hasPkg"
Write-Host "预计算   : $precomputed 个（期望 21）"
Write-Host "泄漏检查 : $(if ($leaked.Count -eq 0) { '干净（无 node_modules / .env / .git）' } else { '发现 ' + ($leaked -join ',') })"

if (-not $hasPkg) { throw "package.json 不在根目录，平台多半识别不了工程" }
if ($leaked.Count -gt 0) { throw "包里混进了禁用项：$($leaked -join ',')" }
if ($precomputed -lt 21) { Write-Warning "预计算缓存少于 21 个，演示可能退化为真实调用" }

Remove-Item $stage, $verifyDir -Recurse -Force -ErrorAction SilentlyContinue
Write-Host ""
Write-Host "OK：可以上传了。"
Write-Host "提醒：ZHIHU_ACCESS_SECRET 不在包里，必须在平台的环境变量里配。"
