# 结构审计与优化清单

> **审计日期**：2026-11-16
> **审计范围**：仓库根目录、`src/`、`scripts/`、`cases/`、`docs/`、构建产物
> **审计方式**：逐文件哈希比对 + 构建产物反查 + 实际执行 `tsc --noEmit` 与 `next build`
> **结论一句话**：**架构不乱，仓库乱。** 真正的问题不是模块边界，是「同一个文件存在多份 + 死文件 + 死配置」。

状态标记：`⬜ 待办` / `🟡 进行中` / `✅ 已完成` / `⏭ 决定不做`

### 执行进度

| 批次 | 范围 | 状态 | 证据 |
| :-- | :-- | :-- | :-- |
| 第 1 批 2026-11-16 | O1–O8、O20（P0+P1 全部） | ✅ 完成 | 见 `docs/DEVLOG.md` 会话 2 |
| **合规批次 2026-11-16** | **O21 错误态与降级提示** | ✅ **完成** | 18 项断言全通过，见会话 5 |
| 第 2 批 | O9–O15（P2 配置与脚本健康） | ⬜ 待办 | — |
| 第 3 批 | O16–O19（P3 测试与结构） | ⬜ 待办 | — |
| 第 4 批 | O13、O22（视觉与色板） | ⬜ 待办 | — |

> **O21 已按官方权重要求插队完成（2026-11-16）**，不再是收尾项。
> 剩余项里没有合规硬项了；下一个影响「完成度 25%」的是**部署到 AiWorks**（见 `PLAN.md §8.5 ①`）。

> **⚠️ O21 已移出常规批次（2026-11-16）**：官方《提交前检查》第 7 条要求
> 「接口失败、额度耗尽和空数据有真实的错误或降级提示」，O21 由体验优化**升级为合规项**，
> 且计入「完成度」25% 的权重（官方权重见 `PLAN.md §2.4.1`）。
> **应提到第 2 批之前或与之并行，不要压到最后做** —— 旧排序把 UI 打磨排在它前面，是反的。

**累计耗直答额度：0 次。**

---

## 0. 先给判断：哪些不该改

在列问题之前，先明确**不建议动**的部分，避免为了"看起来整齐"而付出无收益成本：

| 候选改动 | 结论 | 理由 |
| :-- | :-- | :-- |
| 把 `src/lib` 拆成 `domain/ infra/ features/` 多层 | ⏭ 不做 | 3 周单人项目，扁平 8 个文件远优于 4 层目录。改动面大、收益接近零 |
| 换状态管理 / 引入 UI 组件库框架 | ⏭ 暂不做 | Tailwind + 3 个组件已经够用；P2 打磨用定制 class 比接 shadcn 更快 |
| 把 `pipeline.ts` 全部重写 | ⏭ 不做 | 只拆出纯函数（O16），编排逻辑不动 |
| 加 ESLint 规则集 | 🟡 低优先 | 见 O9，先让 `npm run lint` 不报错即可，不追求规则数量 |

---

## P0 · 安全网（任何重构之前必须先做）

### O1 ✅ 仓库没有 Git

- **证据**：`git status` → `fatal: not a git repository`，根目录无 `.git`
- **影响**：① 任何删除/重构不可逆；② `docs/PLAN.md §2.5` 要求"提交前确认仓库未公开"，没有仓库则这条无从执行；③ 无法回溯"谁在什么时候改坏了什么"，而这正是当前"感觉乱"的根因之一
- **动作**：`git init` → 用现有 `.gitignore` 首次提交 → 之后每个优化项单独一个 commit
- **风险**：低。唯一的坑是首次提交前要确认 `.env.local` 不存在
  - 2026-11-17 更新：`.env.local` **现已存在**（写入 `ZHIHU_ACCESS_SECRET`，用于本地真跑）。它已在 `.gitignore` 第 3 行排除（`git check-ignore -v .env.local` 实测命中），所以这条风险从「文件不存在」变为「提交前跑一次 `git status --short` 确认它是被忽略状态」
- **耗额度**：0

### O2 ✅ 构建编译的是根目录 `app/`，不是 `src/app/`

- **证据**（硬证据，非推测）：`.next/types/app/page.ts` 首行为
  `// File: D:\project\知乎黑客松\黑客松项目\app\page.tsx`，且 `import * as entry from '../../../app/page.js'`
- **影响**：**改 `src/app/**` 对产物零影响**。上一轮已确认两处内容当前逐字节相同，所以还没出事；但这是随时会踩的坑
- **次生问题**：`tsconfig.json` 的 `include` 只有 `src/**` 与 `scripts/**`，根目录 `app/*.tsx` **不在类型检查范围**。`tsc --noEmit` 通过并不代表"实际被编译的代码"通过
- **动作**：删除根目录 `app/`（见 O3），让 Next 回落到 `src/app/`，然后重跑 `tsc` + `build` 复核
- **耗额度**：0

---

## P1 · 删除冗余（低风险、立刻见效）

### O3 ✅ 根目录 `app/`、`components/`、`lib/` 三份遗留副本

- **证据**：10 个关键文件与 `src/` 对应文件哈希一致（`page.tsx`、`layout.tsx`、5 个 route、`pipeline/scoring/cache`）
- **补充发现（比 HANDOVER §2.2 更准确）**：因为 `tsconfig` 把 `@/*` 映射到 `./src/*`，根目录 `app/` 里的 import 全部解析到 **`src/components`** 与 **`src/lib`**。也就是说：
  - 根 `app/` = **活的**（构建真的用它）
  - 根 `components/`、根 `lib/` = **死的**，没有任何代码引用
  - HANDOVER 里"改完 src/ 后 `cp -r src/lib/. lib/`"这一步其实是无效劳动
- **动作**：删三个目录 + 同步修正 `docs/HANDOVER.md §2.2`
- **注意**：**必须先做 O1（git init）**，否则删除不可逆
- **耗额度**：0

### O4 ✅ `看山问诊-项目计划书.md` 是 `docs/PLAN.md` 的过期副本

- **证据**：55,287 字节 vs 77,399 字节，SHA256 不同（`A8139353…` vs `58485FFE…`）
- **影响**：这是**最容易被下一个 AI 误读的文件**——文件名最像"计划书"，内容却是 11/14 的旧版。若据此改代码，会推翻已决策项
- **动作**：删除（`.gitignore` 已排除，删掉不影响任何引用）
- **耗额度**：0

### O5 ✅ 三组重复脚本

- **证据**：逐字节相同（3/3）
  - `scripts/test-zhida.mjs` ≡ `scripts/probes/zhida-capability-quick.mjs`
  - `scripts/test-zhida-slow.mjs` ≡ `scripts/probes/zhida-capability.mjs`
  - `scripts/probe-zhida-rate.mjs` ≡ `scripts/probes/zhida-rate-limit.mjs`
- **关键点**：`package.json` 里 `probe:zhida` / `probe:rate` 指向的是 **`scripts/probes/` 下那份**，所以根目录三份是死文件
- **动作**：删根目录三份
- **耗额度**：0

### O6 ✅ `cases/raw/` 与 `fixtures/zhihu-search/` 完全重复

- **证据**：9 个 `q_*.json` 与 `fixtures/zhihu-search/*.json` **逐一哈希相同**（9/9）
- **影响**：约 240KB 重复数据，且 `cases/raw/` 里是 `q_lc4j.json` 这种无语义命名，`fixtures/` 里是 `langchain4j-version-compat.json`。保留后者
- **动作**：删 `cases/raw/`
- **耗额度**：0

### O7 ✅ 工具产物目录未纳入 `.gitignore`

- **证据**：`git status` 无法验证（无仓库），但 `.gitignore` 中确实无此条目
- **动作**：加入 `.gitignore` 的「工具产物」段
- **耗额度**：0

### O8 ✅ 根目录截图归属不清

- **证据**：`preview-1-初始界面.jpeg`(75KB)、`preview-2-直答对照.jpeg`(106KB)、`preview-3-解法卡.jpeg`(141KB)、`qa-ui.png`(147KB)
- **问题**：`qa-ui.png` 恰好被 `.gitignore` 的 `qa-*.png` 规则忽略，3 张 `preview-*` 却没被忽略 → 会被提交到仓库根目录
- **动作**：移到 `docs/assets/`，统一命名
- **耗额度**：0

---

## P2 · 配置与脚本健康

### O9 ⬜ `npm run lint` 是坏的

- **证据**：`package.json` 有 `"lint": "next lint"`，但 `node_modules/eslint` 不存在，也没有任何 eslint 配置文件
- **额外事实**：Next.js 15 已弃用 `next lint`（16 移除）
- **动作**：二选一 —— ① 真正装 eslint + `eslint.config.mjs`（推荐 `next/core-web-vitals`）；② 暂时删掉这个 script，别留一个必然失败的入口
- **耗额度**：0

### O10 ⬜ `.env.example` 宣传了 4 个不存在的集成

- **证据**：`grep UPSTASH|SUPABASE|OPENAI_API_KEY|LLM_MODEL` 在 `src/` 中 **零命中**（仅 `cache.ts` 注释提到 Upstash）
- **具体未实现项**：`UPSTASH_REDIS_REST_URL/TOKEN`、`OPENAI_API_KEY/OPENAI_BASE_URL/LLM_MODEL`、`NEXT_PUBLIC_SUPABASE_URL`、`SUPABASE_SERVICE_ROLE_KEY`
- **影响**：新 AI 接手会照着模板去配这些变量，甚至"顺手"实现半套，浪费额度与时间。且 `NEXT_PUBLIC_SUPABASE_URL` 被写成安全红线的唯一例外——暗示一个根本不存在的功能
- **动作**：模板瘦身到「实际被读取的 4 个变量」：`ZHIHU_ACCESS_SECRET`、`ZHIHU_OAUTH_APP_ID`、`ZHIHU_OAUTH_APP_KEY`、`ZHIHU_OAUTH_REDIRECT_URI`；其余移到文末「未实现 / 备选方案」小节并明确标注
- **耗额度**：0

### O11 ⬜ `next.config.mjs` 有死配置

- **证据**：`experimental.serverActions.bodySizeLimit: '2mb'`，但全项目**零 Server Action**（所有后端都是 Route Handler）
- **动作**：删掉整个 `experimental` 段
- **耗额度**：0

### O12 ⬜ `tsconfig.json` 的 `exclude: ["legacy"]` 指向不存在的目录

- **动作**：删除该条目；同时把 `include` 补成 `["src/**/*.ts","src/**/*.tsx"]` 之外还要覆盖 `.next/types`（已覆盖），保持现状即可
- **耗额度**：0

### O13 ⬜ Tailwind 定义了 3 组语义色，但零使用

- **证据**：`tailwind.config.ts` 定义 `fits/conflicts/unknown` 三组 `{bg,border,text}`；`grep 'bg-fits|border-fits|text-fits|bg-conflicts|bg-unknown'` → **零命中**。`SolutionCardView.tsx` 里写的是原始 `bg-green-50 border-green-300`
- **判断**：这是"想做设计系统但做了一半"的典型残留
- **动作**：二选一 —— ① 删配置，承认当前用原始色；② 让 `SolutionCardView` 真正改用 `fits.bg` 等（P2 视觉打磨时做，顺带建立统一色板）。**推荐 ②，因为配色统一是"视觉未打磨"的第一诉求**
- **耗额度**：0

### O14 ⬜ `cache.ts` 有 20 行无人调用的死代码路径

- **证据**：`CacheAdapter` 接口、`setRemoteAdapter()`、`remote` 分支全部无调用点
- **判断**：注释说"上线时接 Upstash，接口已抽象好，不会返工"——但 `docs/HANDOVER.md §9` 已决策"不接 Supabase/数据库写入"。要不要留这套抽象，取决于是否真的会上 Redis
- **动作**：先保留（成本低、删了以后要重写），但在注释里标注「未接入，当前无调用点」，避免下一个人以为它在生效
- **耗额度**：0

### O15 ⬜ `manifest.json` 已退化，`--verify` 实际只验 1 个 case

- **证据**：`cases/precomputed/manifest.json` → `caseCount: 1`、`cacheKeys: []`，但目录里实有 **178 个**缓存条目（74 zhihu + 74 global + 30 zhida）
- **机制**：`precompute-cases.ts` 用本次运行的 entries **整体覆写** manifest；且命中 L3 的条目不会被 `startRecording()` 捕获（`cacheGet` 在 L3 命中时直接 return），所以单独重跑一次就得到 `caseCount:1 / cacheKeys:[]`
- **影响**：`npm run precompute -- --verify` 现在只校验 case-001，而文档声称"10/10 零网络调用"——**验证证据与结论不再匹配**
- **动作**：改造 `precompute-cases.ts`：manifest 改为**合并**而非覆写（按 `caseId` upsert），或提供 `--rebuild-manifest` 从现存 L3 文件反推。**不消耗直答额度**（L3 已存在，纯本地重扫）
- **耗额度**：0

---

## P3 · 代码结构与可测性

### O16 ⬜ 零测试，但纯函数一大把

- **现状**：无测试框架、无 `*.test.ts`、`package.json` 无 `test` script
- **可直接测的纯函数清单**（全部不依赖网络）：

  | 函数 | 位置 | 值得测什么 |
  | :-- | :-- | :-- |
  | `judgeApplicability` | `pipeline.ts` | 平台冲突 / 构建工具冲突 / 维度未知 / 推定成功 四条分支 |
  | `inferBuildToolFromContext` | `pipeline.ts` | Gradle 优先于 Maven、`spring.boot.starter`→Maven、无信号→null |
  | `assessStaleness` | `pipeline.ts` | frontier vs 普通领域的阈值差（90/365 与 180/540） |
  | `extractSignatures` | `scoring.ts` | 驼峰异常名、点分路径、连字符包名、噪音词过滤 |
  | `authorityScore` / `freshness` / `voteScore` | `scoring.ts` | 非线性曲线的关键点 |
  | `rankCandidates` 排序确定性 | `scoring.ts` | 同分时按 ContentID 兜底 —— **这条最该测**，它保护预计算不穿透 |
  | `inferTechProfile` | `profile-infer.ts` | 抗噪：3 条技术内容 → confidence ≤ 0.25 |

- **动作**：用 Node 内置 `node:test` + `tsx`（已是依赖，零新增包）写 `npm test`
- **为什么值得**：① 不耗直答额度；② 上面这些函数都是"改了就会静默影响排序/适用性"的高风险点；③ 官方要"选交材料/开发日志"，测试输出是好证据
- **耗额度**：0

### O17 ⬜ `pipeline.ts` 混了三种职责（350 行）

- **现状**：编排（`diagnose` ~110 行）+ 领域规则（`judgeApplicability` + `inferBuildToolFromContext` ~105 行）+ 时效规则（`assessStaleness` ~25 行）+ 组装
- **动作**（渐进，不重写）：
  ```
  src/lib/pipeline/
    index.ts           re-export（保持现有 import 路径不变）
    diagnose.ts        只留编排
    applicability.ts   judgeApplicability + inferBuildToolFromContext
    staleness.ts       assessStaleness
  ```
- **收益**：规则文件可独立单测、`diagnose.ts` 降到约 180 行、后续改权重/阈值不用读整个管线
- **耗额度**：0

### O18 ⬜ 脚本之间重复代码

- **证据**：`eval.ts` 与 `precompute-cases.ts` 各自定义了一份 `CaseFile` 接口和 `loadCases()`，逻辑几乎相同；`eval.ts` 内部 URL 归一化写了两遍（`findTargetRank` 里的 `norm`、`evalFull` 里又一份）
- **动作**：抽 `scripts/lib/cases.ts`（`CaseFile` 类型 + `loadCases` + `normUrl` + `findTargetRank`）
- **耗额度**：0

### O19 ⬜ 一处类型谎言

- **证据**：`src/app/api/diagnose/route.ts:37` → `inferred: inferred as any`；而 `page.tsx` 传的 `domain` 是 `string | null`，`DiagnoseOptions.inferred.domain` 要求 `Domain | null`
- **动作**：在 `schema/user-profile.ts` 里导出 `InferredProfileSchema`（`{ platform: string|null, domain: Domain|null }`），route 与 page 都引它，去掉 `as any`
- **耗额度**：0

### O20 ✅ 文档漂移已修正

- `README.md:57` 写"截断 Top12"，代码 `topK = 18`（HANDOVER 也是 18）
- `README.md:156` 写 prompt「保留版本对比能力」，实际只有一个版本、无任何版本机制
- **动作**：改 README / 删掉未兑现的承诺
- **耗额度**：0

---

## P4 · 产品与交付（不阻塞结构优化，但决定名次）

### O21 ✅ 前端缺失败态与可中断性 —— **已升级为合规项**

- **原现状**：`/api/diagnose` 抛错时只在日志区追加一行文字；连接失败只有 `'连接失败'`；无法取消已发起的问诊；无骨架屏
- **⚠️ 升级理由（2026-11-16）**：官方《提交前检查》第 7 条明确要求
  「**接口失败、额度耗尽和空数据有真实的错误或降级提示**」。
  这不只是体验问题，**不满足会影响合规**，同时计入「完成度」25% 的权重
- **✅ 已完成（2026-11-16）**：
  - 新增 `src/lib/errors.ts`：`classifyError()` 把技术错误串翻译成用户可行动的说法，
    规则按「额度 → 限流 → 凭证 → 网络 → 结构」排序（额度必须早于限流判断，两者的用户动作完全不同）
  - 新增 `src/components/StateNotice.tsx`：error / warning / info 三档语气。
    **额度耗尽刻意用 warning 而非 error** —— 它不是故障，涂红会让用户以为产品坏了
  - `page.tsx` 接入：`AbortController` 取消、`!res.ok` 分支解析 JSON 错误体、
    SSE 半截帧容错、空结果两种情形区分（"一条没搜到" vs "搜到了但没解法"）、骨架屏
- **验证证据**：typecheck exit 0；build exit 0（首页 5.7→8.31 kB）；
  在生产服务上实跑 18 项断言全部通过，含真实 SSE 错误帧与 400 JSON 分支（见 `docs/DEVLOG.md` 会话 5）
- **耗额度**：0（纯前端）

### O22 ⬜ 视觉未打磨（已知项，P2）

- 现状是手写 Tailwind，配色散落（`slate-900` / `green-50` / `amber-200` / `indigo-600` 并存），无统一间距节奏
- **动作**：与 O13 合并处理 —— 建立一套 4 个语义色 + 2 档间距，全站替换
- **耗额度**：0

### O23 ⬜ 缺 `.gitattributes`，换行符不统一

- **证据**：`git commit` 时出现 4 条 `warning: LF will be replaced by CRLF the next time Git touches it`
- **影响**：本机 `core.autocrlf` 生效，工作区是 CRLF、仓库是 LF。多人/多机协作或跨平台部署时容易产生"整文件 diff"噪音
- **动作**：新增 `.gitattributes`：`* text=auto eol=lf`（配合 `*.png *.jpeg binary`），然后 `git add --renormalize .`
- **风险**：低，但会产生一次全量归一化提交，建议在下次功能提交之前单独做
- **耗额度**：0

### O24 ✅ 「填入示例」与预计算缓存不一致，Demo 第一下点击就会报错

- **证据**：`page.tsx` 的 `EXAMPLE` 共 **299 字**，`cases/precomputed/manifest.json` 里 case-001 的 `userInput` 共 **343 字**；首个差异在第 285 字符——示例漏了 ` (OpenAiChatModelAutoConfig.java:42)` 这处行号，结尾也少了「谁动了我的代码？」
- **影响**：L3 缓存以「输入文本的 sha256」为键，差一个字符就 miss。于是点「填入示例」→ 绕过缓存 → 打真实接口 → 没有 Secret 时报「密钥未设置」。**现场演示的第一个动作就会失败**，而且失败原因看起来像产品坏了，不像缓存没命中
- **动作**：把 `EXAMPLE` 对齐到 manifest 原文，并在常量上方加注释说明「必须逐字节一致，改动需同步 manifest 或重跑 `precompute`」
- **验证证据**：`EXAMPLE === manifest.userInput` → `true`；端到端 POST `/api/diagnose` → HTTP 200、4 张卡、120 候选、128 ms、4 张卡全判 `fits`（见 `docs/DEVLOG.md` 会话 6）
- **遗留**：演示输入仍是**双源**（页面常量 + manifest）。长期应让 `precompute` 脚本与页面共用同一份 `cases/demo-input.ts`，从结构上消灭漂移
- **耗额度**：0（修的是文本，不是重跑预计算）

### O25 ✅ 平台匹配只做字面量包含，把「Ubuntu」判成非 Linux

- **证据**（真实调用，非推测）：同一问题补上「系统是 Ubuntu 22.04」后，两张卡被判定为 `conflicts`，理由是
  **「你的环境是 Ubuntu 22.04，此方案适用于 Linux」**。旧实现只做 `pl.includes(up) || up.includes(pl)`，`"linux".includes("ubuntu 22.04")` 为 `false`
- **影响**：这是**自相矛盾的结论**——Linux 发行版被判为不是 Linux。它比"漏判"更伤：用户看到这一句，会连带不再相信另外三张卡的 `fits`。产品全部的信任都压在"判定靠得住"上
- **动作**：`pipeline.ts` 新增 `platformFamilies()` / `platformsOverlap()`，把发行版折叠到族（linux / windows / macos），字面量比较保留为第一道快路径；WSL2 只折叠到 linux（Windows 专有操作在 WSL 里并不适用于宿主，宁可漏判不可误判）
- **验证证据**：修复前后对同一输入重跑（缓存命中，0 额度）：`{"fits":2,"conflicts":2}` → `{"fits":4}`；未补环境的对照组仍为 `{"unknown":4}`（这是正确行为）
- **遗留**：`versions` / `hardware` / `prerequisites` 目前**只参与"信息是否足够"计数，不参与冲突判定**。所以补「RTX 4090」不会改变任何判定结果，只有补平台/构建工具才会。这个不对称要在 UI 上说明，否则用户以为补了没用
- **耗额度**：0（A/B 各 2 次直答用于发现与验证，见 `docs/DEVLOG.md` 会话 6 续）

### O26 ✅ 用户不知道该写环境，判定只能停在 unknown

- **证据**（2026-11-17 实测）：Docker/Ollama 问题不写系统时，`platform: null` → 4 张卡全 `unknown`，理由统一是「此方案限定 Linux，但你未说明所用平台」；仅补一句「系统是 Ubuntu 22.04」→ 4 张全 `fits`
- **根因**：`buildDeconstructPrompt` 的「只抽取用户明确说出的信息，严禁推断」是对的，但它把补全责任转移给了不知道要写的用户
- **第一版做错了**：在页面常驻固定 chips（平台/运行时/工具链）。它只覆盖 Java/JS 后端排障这一类问题，对「模型为什么不用工具」「RAG 召回不准」毫无意义。**已删除**，教训见 `docs/DEVLOG.md` 会话 8 的决策
- **最终形态（动态澄清）**：
  - 问题来自 `deconstruct` 的 `missingCritical`——本来就是模型针对**这一道题**生成的，**不需要额外一次 LLM 调用**
  - 选项由本地规则表推导（`src/lib/clarify.ts`）：是非题→是/否；系统→OS 三选；显卡→三品牌；推导不出的走自由输入；每条都能答「不确定」
  - 流程两段：`读题(1 次直答) + 检索(并发，进缓存)` → 澄清面板 → `抽取(1 次直答)` → 卡片
  - 新增 `src/components/ClarifyPanel.tsx`、`src/lib/clarify.ts`、`POST /api/clarify`
  - `pipeline.ts` 拆成 `prepare` / `synthesize` / `clarify` / `diagnose`；环境补全拆成 `applyInferredProfile`（猜）→ `applyAnswers`（说）
- **验证证据**（真实接口）：
  - `/api/clarify` 对 Docker 问题返回 4 条动态条目，选项分别为「Windows/macOS/Linux/不确定」「是/否/不确定」「自由输入」「自由输入」——**按问题类型自动变化**
  - 带 1 条回答（平台=Linux）出卡：8.9 s，`environment.platform: "Linux"`，`missingCritical` 由 4 条降为 3 条，4 张卡全 `fits`（改动前为 `unknown`×4）
  - 澄清阶段 0.5 s（解构与检索全部命中缓存）
  - `tsc` exit 0；`next build` exit 0，首页 9.4 kB，路由增至 8 条
- **成本结论**：一次问诊仍是 **2 次直答**（读题 1 + 抽取 1），跳过澄清也是 2 次；只改回答重跑是 1 次
- **耗额度**：3 次直答（测试用），检索 0
- **遗留**：`versions` / `hardware` 仍不参与冲突判定（见 O25 遗留）；`missingCritical` 的质量依赖模型，若模型生成废话条目，面板就会问废话

### O27 ✅ 回答「是」被当成构建工具名，判出「你使用 是，此方案基于 Maven」

- **证据**（用户实测发现 + 本地复现）：演示案例的澄清条目是
  「构建工具及依赖声明方式（Maven/Gradle、**是否**用 BOM 或统一版本变量）」，
  面板却只给了 `["是","否","不确定"]`。用户选「是」，`environment.buildTool` 被写成 `"是"`，
  判定输出 `conflicts`，理由是「你使用 是，此方案基于 Maven」
- **两个根因**：
  1. `deriveClarifyOptions` 把泛化的「是否」规则排在第 1 位，吃掉了「构建工具」这个具体维度
  2. `applyAnswers` 无条件把回答字符串写进结构化字段，没有任何值域校验
- **动作**：
  - 规则重排：构建工具 → 系统 → 运行时 → 显卡 → 模型 → **是否（兜底）**
  - 新增 `ANSWER_VALUE_PATTERNS`：回答必须"像这个维度的值"才写入环境，
    否则不写（但问题仍算问过，不再追问）。这是第二道防线，防止改动回潮或用户手打「是」
  - 构建工具比较由严格相等改为「包含」：`Maven` / `Maven Wrapper` / `Apache Maven` 视为同一件事，避免假冲突
- **验证证据**：
  - 选项：该条目由 `["是","否","不确定"]` → `["Maven","Gradle","npm","pip","不确定"]`；「是否同时引入多个模块」仍是「是/否/不确定」
  - 单测式断言 6/6 通过：`Maven`→fits、`maven`→fits、`Maven Wrapper`→fits、`Gradle`→conflicts（理由正确）、`是`→不写入→unknown、`不确定`→不写入→unknown
  - 端到端（真实接口，1 次直答）：示例问题 + 回答 `Maven` → `buildTool:"Maven"`，3 `fits` + 1 `unknown`，**脏判定卡片数 0**
  - `tsc --noEmit` exit 0
- **耗额度**：1 次直答（端到端验证），检索 0

### O28 ✅ 缺失条件改为结构化条目（模型标注维度 + 一条只问一件事）

- **动机**：O27 只是止血。只要仍在「用正则从问题文本猜维度」，中文分隔符的语义过载
  （「及」既连接同义成分，也连接两个独立问题）就必然继续出错；复合问题也永远问不全
- **动作**：
  - `user-profile.ts`：`missingCritical` 由 `string[]` 改为 `MissingCondition[]`
    （`{ dimension, question }`，dimension 六选一：platform / runtime / buildTool / hardware / versions / other）。
    兼容旧格式：纯字符串自动转成 `dimension: 'other'`
  - `prompts/deconstruct.ts`：输出规格改为对象数组，并明确要求**一条只问一件事**，
    给出正反例（禁止举例、列举选项、括号补充）
  - `clarify.ts`：删除关键词规则表，改为 `DIMENSION_OPTIONS` 维度查表；
    `other` 且以「是否/有没有」开头时给是/否/不确定
  - `pipeline.applyAnswers`：维度优先取模型标注值，找不到才退回关键词（旧数据兜底）
  - `scripts/precompute-cases.ts`：manifest 的 `totalCacheKeys` 改为按**磁盘实际文件**计数
    （增量重跑时旧逻辑会把 17 个条目记成 3 个）
- **验证证据**：
  - 真实解构输出：`[buildTool] 构建工具是哪个`（选项 Maven/Gradle/npm/pip/不确定）、
    `[versions] 升级前后 LangChain4j 各模块的版本号分别是多少`（自由输入）、
    `[other] 依赖版本是怎么声明的`（自由输入）、`[versions] Spring Boot 的版本是多少`（自由输入）
    —— 原来的复合条目被成功拆成两条
  - 单位断言 6/6：`Maven`→fits、`是`→不写入→unknown、`Gradle`→conflicts、
    `Ubuntu 22.04`→fits（平台族匹配）、`不确定`→不写入→unknown、`other` 回答→不写环境
  - 端到端（全部命中预计算缓存）：`/api/clarify` 775 ms、4 条结构化条目；
    `/api/diagnose` 250 ms、3 卡全 `fits`
  - 离线校验：`precompute --verify` → **网络调用 0 次 / 16 ms**（重建缓存后）
  - `tsc` exit 0
- **代价**：任何 prompt 改动都会让 L3 预计算缓存全部失效，必须重跑 `precompute`。
  本次重建后目录内 20 个条目，覆盖 8 条查询 × 2 接口 + 3 次直答
- **遗留**：`multiAngleSearch` 用 `allSettled` 静默丢弃失败的检索（首次重建时有 2/16 条
  因限流失败却没报警），表现为候选数从 120 掉到 111。预计算时应把失败暴露出来

### O29 ✅ 检索失败被静默丢弃，候选少了几十条却看起来像"网上没有"

- **证据**（2026-11-17 预计算重建时暴露）：16 条检索请求中有 2 条因限流失败，
  `multiAngleSearch` 的 `if (r.status !== 'fulfilled') continue` 直接跳过，
  候选数 120 → 111，**界面上没有任何提示**。最后是离线校验报「3 次网络调用」才牵出来
- **危害**：比报错更危险。用户看到的是"候选少一点"，实际是检索挂了——
  他会怀疑产品搜得不够，而不是重试
- **动作**：
  - `client.ts`：新增 `onQueryFailure` 回调；失败请求重试 1 次（800 ms 间隔）；
    **全部失败时抛错**（`检索全部失败（N 条请求…）`），不再返回空数组
  - `pipeline.ts`：`search:done` 事件新增 `failedCount`
  - `page.tsx`：日志在有失败时追加「（N **次检索请求**失败，结果可能不完整）」
  - `precompute-cases.ts`：打印失败条数；**case 整体失败（`entries !== cases`）也判失败**；
    `pass && !complete` 时打 `△` 而不是 `✓`
- **验证证据**（含测试 agent 两轮复核）：
  - 单元测试 **7/7**（mock fetch，零额度）：重试成功 / 一条持续失败仍保留其他候选 /
    全部失败抛错 / 合法空结果不抛错 / 双端点失败上报 2 次 / **鉴权错误分类为 auth** / 限流分类为 rate
  - 失败退出码实测：临时 case + 无效密钥 → `exit code: 1`，「1/1 个 case 预计算失败」
  - `tsc --noEmit` exit 0；`next build` exit 0（`BUILD_ID` 存在）
  - 离线回归：`precompute --verify` 网络调用 0 次 / 22 ms
- **测试 agent 抓出的关键缺陷（已修）**：聚合错误串原本写死「多为网络或频率限制」并让 rate
  正则匹配 `检索全部失败`，导致**缺 Secret / 20001 都被误判成"请求太频繁"**——
  正是 O29 要消灭的「把故障说成别的东西」。现改为透传底层第一条错误
- **耗额度**：0 次直答、0 次检索（全部 mock 或缓存）
- **遗留**：
  - 重试只有 1 次、800 ms 固定间隔，未做指数退避（限流场景可能立刻再被限）
  - `Code=10001`（参数错）落到 fallback `server`，文案不准；503 返回 HTML 会被判成 `structure`
  - 正常 precompute 的 `✓` / `△` 两行只有代码审查，没有执行证据（风险极低）

### O30 ✅ 直答返回 HTML 网关页时，界面只说「非 JSON」，丢掉状态码且不重试

- **现象**（用户实测）：带着澄清回答跑问诊，界面报
  `直答返回非 JSON: <!doctype html><html lang=zh-CN>…`
- **排查过程**：
  - 直连 `v1/chat/completions` 最小 prompt 两次 → 均为 `200 + application/json`（响应头 `server: BLB`）
  - 用**完全相同的 30.8 KB 抽取 prompt**（18 条证据 + 澄清回答）复现 → 同样 `200 + JSON`，抽取正常
  - 结论：接口本身正常，用户遇到的是**平台网关偶发返回的 HTML 拦截页**，与 prompt 体积、签名、数据都无关
- **根因**（两处）：
  1. `rawZhida` 一解析失败就 `throw`，且只截 body 前 200 字——**HTTP 状态码与 content-type 全丢**，
     用户和开发者都无法判断是 403 还是 502
  2. 只对 `429` 重试，网关页不重试；而网关页恰恰是最典型的瞬时可恢复故障
- **动作**：
  - `client.ts`：先读 body 再解析；非 JSON 时按 `5xx / 403 / 429 / 200-but-HTML` 判定为偶发，
    短退避重试（1.5s → 2.7s → 4.9s，比 429 的 7s 起更短）；重试耗尽后抛错并带上
    `HTTP 状态 + content-type + body 前 120 字`
  - `401 / 400 + HTML` 不重试，立即抛（凭证/参数问题重试无意义）
  - `errors.ts`：新增网关页规则并**排在 `structure` 之前**——错误串里含「JSON」二字，
    否则会被判成「模型没按约定格式返回」，把网关故障说成模型问题
- **验证证据**：
  - `scripts/tests/zhida-gateway.test.ts` **6/6**：
    `200+HTML（事故原型）重试后成功` / `503+HTML 重试后成功` /
    `始终 503 时恰好 4 次请求且错误串含 HTTP 503 与 text/html` /
    `网络层 ECONNRESET 也重试` / `401+HTML 不重试` / `分类为 server 而非 structure`
  - `scripts/tests/multi-angle-search.test.ts` **7/7**（无回归）
  - `tsc --noEmit` exit 0；`next build` exit 0（`BUILD_ID` 存在）
- **测试 agent 第二轮抓到的缺口（已修）**：
  1. `200 + HTML`（正是事故原型）**零覆盖**——把那一行删掉，原 3 条断言仍全绿
  2. 网络层异常（超时/连接重置）完全不重试，而直答并发是 `pLimit(1)`，一次挂死会堵住后续所有调用
  3. 新增测试没注册进 `package.json`
  已补：`200+HTML`、`始终 503 恰好 4 次`、`ECONNRESET 重试` 三条断言；加 `AbortSignal.timeout(90s)`；
  网络层异常走短退避重试；新增 `npm run test:zhida`
- **耗额度**：3 次直答（2 次最小探测 + 1 次真实 prompt 复现），检索 0
- **遗留**：
  - 真实网关抖动无法在本地复现，重试是否足够只能靠线上观察
  - `429 + HTML` 现在统一走 429 长退避（与 `429 + JSON` 一致），代价是极端情况下多等几秒
  - 错误串里只保留 body 前 120 字，排障时想看更多需要临时打开日志
  - `zhida` 的超时是 90s；若一次真挂满，用户侧最多等 90s × 4 次重试（实际很少触发）

### O31 ✅ 一期：知乎登录 + 本机问诊历史

- **需求**：用户希望 ① 用知乎账号登录；② 每人问答记录可保存；③ 能回看历史
- **部署前提（已更正）**：官方允许云主机 / CloudBase / AiWorks 三种部署路径（PLAN §2.6），
  **选哪一种是作者的决定**。此前文档把 AiWorks 当成既定目标，并推出"不能上数据库"的结论——那是假设，不是事实。
  一期用 `localStorage` 的真实理由：它**不阻塞任何部署选择**（零数据库也能跑），且演示/自测够用。
  若最终部署到云主机，可把存储层换成数据库做跨设备历史（`src/lib/history.ts` 已隔离）
- **动作**：
  - `src/lib/history.ts`：zod 校验的存取层，上限 100 条、超限淘汰最旧、单条坏数据不连累整体、
    写满时砍半重试、按 `ownerUid` 归属
  - `src/lib/zhihu/identity.ts`：`openapi.zhihu.com/user` + **uid 无损解析**（int64 超 JS 安全整数，
    正则提取，全程不进 Number）
  - `src/app/api/me/route.ts`：登录态（未登录/过期都返回 200，不当作故障）
  - `src/app/api/auth/logout/route.ts`：退出只清 cookie，不动本机记录
  - `src/app/api/auth/callback/route.ts`：补 state 校验（此前只下发从不校验）
  - `src/app/history/page.tsx`：列表 + 展开详情（直接渲染已存卡片）+ 删除 + 清空
  - `src/app/page.tsx`：问诊成功后写入历史；顶栏加「问诊历史」入口
- **验证证据**：
  - `scripts/tests/history.test.ts` **11/11**：读回 / 超限淘汰 / 坏数据容错 / 砍半重试 / 写满报 quota /
    按 uid 过滤 / 删除清空 / uid 无损（`2^53+1` 走 `JSON.parse` 会变成 `9007199254740992`）/
    uid 多次出现 fail-closed / 读失败拒绝覆盖写 / 删除返回布尔
  - `scripts/tests/auth-state.test.ts` **3/3**：state 四分支判定 / 302 多 Set-Cookie / authorizeUrl 带 state
  - 四套测试合计 **27/27**；`tsc --noEmit` exit 0；`next build` exit 0
  - 路由实测：`/` 200、`/history` 200、`/api/me` → `{"authenticated":false,"oauthAvailable":false}`；
    `/api/auth/logout` → 302 + 清 cookie；`/api/auth/callback` 无 state cookie → 302 拒绝
- **耗额度**：0 次直答、0 次检索（历史是读本地，打开历史不重算）
- **两轮测试 agent 抓出的必修项（已全部修复）**：
  1. `Response.redirect()` 的 headers 是 immutable，追加 `Set-Cookie` 必抛错 → **登录三路由实际全 500**
     （实测 `THROWS: immutable`），改用 `redirectWithCookies()`
  2. `state` 只写 cookie 没写进授权 URL → CSRF 校验永不执行；已 `authorizeUrl(uri, state)`
  3. 成功回调漏了 `?oauth=ok` → 绿色横幅是死代码；已补，并用 `/api/me` 结果把关防伪造
  4. `ownerUid` 取晚了会存成匿名；改为开跑前 `ensureMe()`
  5. `?oauth=failed` 无人消费导致登录失败静默；已在历史页展示原因
  6. state 无 cookie 时可绕过；已 fail-closed
- **遗留（关键）**：
  - **登录仍无法端到端验证**：缺 `ZHIHU_OAUTH_APP_ID` / `APP_KEY`，只验证到「未配置时优雅降级」
  - OAuth token 仅 1 小时且官方无 refresh_token → 用户每小时要重新登录
  - 平台若不回传 `state`，CSRF 校验只能降级为日志告警（已把 state 发出去，回传与否取决于平台）
  - localStorage 约 5 MB、换设备即丢；文案已如实写「本机」
  - 「显示本机全部记录」可跨账号查看同设备记录（UI 有标注），属设备信任模型而非账号隔离

---

## 执行顺序建议

```
第 0 步（合规，可随时插队） O21 错误态与降级提示   ← 官方硬要求，别拖到最后
第 1 步（30 分钟，零风险）   O1 git init         ← ✅ 已完成
第 2 步（30 分钟，需复核）   O2 + O3 删根副本     ← ✅ 已完成
第 3 步（15 分钟，纯删除）   O4 O5 O6 O7 O8      ← ✅ 已完成
第 4 步（1 小时，纯配置）    O9 O10 O11 O12 O14 O15 O20
第 5 步（2 小时，需谨慎）    O16 O17 O18 O19     ← 单测先写，再拆文件
第 6 步（视觉）              O13 O22             ← 权重仅 10%，放最后
第 7 步（演示保障，已做）     O24 示例文本对齐缓存 ← ✅ 已完成
第 8 步（产品能力，已做）     O26 背景面板        ← ✅ 已完成
```

**全程耗直答额度：0 次。** 以上没有一项需要重跑 `precompute`。
