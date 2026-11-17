# AGENTS.md · 本仓库的协作约定

> 任何 agent（人或其他 AI）在本仓库动手之前先读这一页。
> 与 `docs/` 下的文档冲突时，以本文的**流程**约定为准，技术事实以 `docs/PLAN.md` 为准。

## 1. 工作循环（硬性）

```
先计划 → 再动手 → 独立测试 agent 验证 → 自修 → 交给用户检查
```

### 1.1 先计划

动任何代码之前，先给出计划并留痕：

- 明确要改哪些文件、每个文件改什么、为什么
- 明确**验证方式**（哪条命令、看到什么算通过）
- 明确额度成本（直答 / 检索各几次）；不预估就是不合规
- 计划写进回复里；超过 5 个文件的改动同时落到 `docs/plans/YYYY-MM-DD-<topic>.md`

计划没有"验证方式"这一栏，等于没计划。

### 1.2 再动手

- 一次只做一件事；改完先自查（`tsc` / `build` / 相关脚本）
- 不要在同一次改动里混入无关重构
- prompt 改动会使 L3 预计算缓存全部失效，必须重跑 `precompute` 并跑 `--verify`

### 1.3 独立测试 agent

**每次修改完成后，派一个独立 agent 做验证，而不是自己说"我测过了"。**

交给测试 agent 的信息必须包含：

1. 改了什么、预期行为是什么
2. 具体验证清单（可执行的命令 + 判据）
3. 禁止事项（例如：不许为了测试消耗直答额度；不许改产品代码）

测试 agent 只报告事实，不改代码。它报出的问题由**实现方**修，修完再测一轮，直到通过。

> ⚠️ 已知环境限制：本机子 agent 的 shell 可能被 ACL 拦住
> （`SetNamedSecurityInfoW failed Win32 5`，DSH 无法给工作区写入权限），
> 此时子 agent 只能做「文件系统证据 + 静态审查」，**命令由 lead 执行并把原始输出发给它判定**。
> 这不是跳过测试，只是执行者换了人；证据仍然要贴原始输出。

### 1.4 交给用户检查

循环结束后再交付，并说明：

- 改了什么（文件级）
- 验证证据（命令 + 实际输出，不是"应该没问题"）
- 已知遗留与风险
- 消耗的额度

## 2. 汇报口径

禁止写"应该可以""估计没问题"。只写：

- 跑过的命令与实际结果（`tsc exit 0` / `网络调用 0 次 / 16 ms`）
- 没验证的，明说"未验证"

## 3. 额度纪律

- 直答 100 次/自然日，是项目最紧的资源。任何消耗都要在回复里记账
- 测试优先用**缓存命中**或**本地纯函数断言**，不要用真实调用验证可以离线验证的东西
- 需要真实调用时，先说明要花几次，再花

## 4. 文档

| 文件 | 什么时候更新 |
| :-- | :-- |
| `docs/DEVLOG.md` | 每次会话结束，追加一条（只增不改） |
| `docs/OPTIMIZATION.md` | 优化项状态变化 |
| `docs/HANDOVER.md` | 进度与下一步变化 |
| `docs/PLAN.md` | 结构性决策变更 |
| `docs/specs/` | 功能设计 |

## 5. 已知坑（踩过的，别再踩）

- `npm run dev` / `npx` 在本会被 PowerShell 执行策略拦住 → 用 `node node_modules\next\dist\bin\next dev`
- 脚本里读不到 `.env.local` → `node --env-file=.env.local node_modules\tsx\dist\cli.mjs <script>`
- `tsx` 跑含顶层 await 的脚本会报 CJS 错误 → 包进 `async function main()`
- PowerShell `Get-Content` 读 UTF-8 中文会乱码 → 校验 JSON 用 `node -e "JSON.parse(...)"`，不要用 `ConvertFrom-Json` 直接吃 `Get-Content` 结果
- `cases/precomputed/*.json` **已入库**（20 个缓存 + manifest，约 555 KB），目的是让服务器 `git clone` 后就能离线演示。
  改 prompt / 权重后必须重跑 `npm run precompute` 并一起提交，否则镜像和仓库里带的是旧缓存
- `output: 'standalone'` 的产物追踪只跟 `import`，**跟不到** `src/lib/cache.ts` 里 `process.cwd()/cases/precomputed` 的运行时读取 → 镜像里必须显式 `COPY cases`，漏了 L3 全落空
- 改动 `src/lib/prompts/**` 会让全部 L3 缓存失效
