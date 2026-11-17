# 开发日志

> **性质**：按时间追加（append-only），**只增不改**。每次开发会话结束前追加一条。
> **为什么有这个文件**：① 官方建议提交「开发日志」作为选交材料（`docs/PLAN.md §8.5 ③`）；② 本项目多人/多 AI 接手，没有日志就会出现"谁改了什么、为什么改、验证过没有"全部丢失——这正是当前仓库混乱的根因之一。
> **与其它文档的分工**：
> | 文档 | 回答什么 | 更新时机 |
> | :-- | :-- | :-- |
> | `docs/DEVLOG.md`（本文件） | **什么时候、谁、做了什么、验证结果如何** | 每次会话结束 |
> | `docs/HANDOVER.md` | 现在进度如何、下一步做什么、哪里有坑 | 进度变化时 |
> | `docs/PLAN.md` | 为什么这么决策、实测数据是什么 | 结构性决策变更时 |
> | `docs/OPTIMIZATION.md` | 有哪些待优化项、优先级如何 | 优化项状态变化时 |

---

## 撰写规则（硬性）

1. **一条日志 = 一次会话**。会话跨天则拆两条。
2. **必须写"验证证据"**，不许写"应该没问题"。能跑的命令要贴实际结果（`tsc exit 0` / `build ✓` / `网络调用 0`）。没验证就写"未验证"。
3. **必须写"耗额度"**。直答总额度只有 100 次，任何消耗都要记账。
4. **改动必须可回滚**：写了改了哪些文件；如果删了文件，注明是否已进 Git。
5. **决策要记理由**，尤其是"决定不做"的事——避免下一个人重新讨论。
6. **发现问题但没修**，记到「遗留」并同步到 `OPTIMIZATION.md` 编号，不要只留在对话里。

### 条目模板

```markdown
## YYYY-MM-DD · 会话主题

**目标**：
**结论**：一句话

### 改动
| 文件 | 动作 |
| :-- | :-- |

### 验证
| 检查项 | 命令 | 结果 |
| :-- | :-- | :-- |

### 耗额度
- 直答：N 次（累计 X/100）
- 检索：N 次

### 决策
- 

### 遗留
- 

### 下一步
- 
```

---

## 2026-11-16 · 会话 1：项目通读 + 结构审计

**目标**：通读整个项目，判断结构/框架是否有优化空间，建立开发日志制度。

**结论**：**架构不乱，仓库乱。** 管线、数据结构、打分模型的设计是自洽且有实测支撑的，不需要重构；真正的"乱"来自同一文件存在多份副本、死文件、死配置、坏掉的 npm script。共识别 22 项，其中 4 项为 P0/P1 硬问题。

### 改动

| 文件 | 动作 |
| :-- | :-- |
| `docs/OPTIMIZATION.md` | 新增：结构审计报告 + 22 项分级优化清单 |
| `docs/DEVLOG.md` | 新增：本文件，建立开发日志制度 |

> 本次**未修改任何源码**。所有优化项均待确认后执行。

### 验证

通读 + 实测，证据如下：

| 检查项 | 命令 | 结果 |
| :-- | :-- | :-- |
| 类型检查 | `node node_modules/typescript/bin/tsc --noEmit` | ✅ exit 0，无错误 |
| 生产构建 | `node node_modules/next/dist/bin/next build` | ✅ 编译成功，9 个页面，7 条路由，First Load JS 103 kB |
| 根目录副本同步性 | 10 个关键文件 SHA256 比对 | ✅ 10/10 与 `src/` 一致（但**构建实际用的是根 `app/`**，见下） |
| 重复脚本 | SHA256 比对 | ⚠️ 3/3 逐字节相同（死文件） |
| `cases/raw` vs `fixtures` | SHA256 比对 | ⚠️ 9/9 逐字节相同（纯重复） |
| 过期计划书 | SHA256 + 字节数 | ⚠️ 根目录 55,287B ≠ `docs/PLAN.md` 77,399B（过期副本） |
| eslint 可用性 | 检查 `node_modules/eslint` | ❌ 未安装 → `npm run lint` 必然失败 |
| Git 仓库 | `git status` | ❌ 不是 git 仓库 |
| 预计算覆盖 | 统计 `cases/precomputed/` | ✅ 178 个条目（74+74+30），覆盖 10 个 case |
| 预计算 manifest | 读 `manifest.json` | ⚠️ 已退化为 `caseCount:1 / cacheKeys:[]` |
| 环境变量 | 检查 `.env.local` 与系统变量 | ❌ 均未设置 → 当前只能跑预置 case |
| 死配置 | grep 语义色 / 未用 env / serverActions | ⚠️ 详见 OPTIMIZATION O10/O11/O13/O14 |

### 本次最重要的三个发现

1. **构建编译的是根目录 `app/`，不是 `src/app/`**（硬证据：`.next/types/app/page.ts` 首行注释与 import 路径均指向根 `app/`）。上一轮的 HANDOVER 说"改完 src/ 要手动同步"是对的，但漏了更严重的一层：根 `app/*.tsx` **不在 `tsconfig` 的 include 范围内**，所以"`tsc` 通过"并不能证明实际被编译的代码通过。
2. **根 `components/` 与根 `lib/` 其实是死目录**。因为 `@/*` 映射到 `./src/*`，根 `app/` 里的 import 全部落到 `src/`。所以 HANDOVER §2.2 里 `cp -r src/lib/. lib/` 这步是无效劳动。
3. **没有 Git 仓库**。这既让所有清理动作不可逆，也让官方要求的"确认仓库未公开"无从执行。

### 耗额度

- 直答：**0 次**（累计 0/100）
- 检索：**0 次**
- 说明：本次全部为本地读文件、哈希、`tsc`、`build`，不触网。唯一一次 `next build` 产出的 `.next` 已被 gitignore。

### 决策

- **不重构目录结构**。`src/lib` 扁平 8 文件的划分对 3 周单人项目是合适的；拆成多层是负收益。只做「拆出纯函数」这一处渐进改动（O17）。
- **优化顺序以 Git 为第一优先**。没有版本控制就动删除，风险不可接受。
- **开发日志成为固定制度**，每次会话追加，不覆盖。

### 遗留

- OPTIMIZATION.md 中 O1–O22 全部待办。
- 本机 `npx` 被 PowerShell 执行策略拦截（`npx.ps1` 无法运行），改用 `node node_modules/<pkg>/bin/...` 直接调用。后续脚本统一用这种写法，或在文档里注明。
- Windows 文件沙箱无法为本工作区授权（`SetNamedSecurityInfoW failed Win32 5`），每条 shell 命令都需要一次提权审批。不影响文件读写工具。

### 下一步

1. 与项目发起人确认优化范围（是否执行 P0/P1）。
2. 执行 O1 `git init` + 首次提交。
3. 执行 O2/O3 删除根副本，并重跑 `tsc` + `build` 复核。

---

## 2026-11-16 · 会话 2：执行 P0+P1 清理

**目标**：执行 `OPTIMIZATION.md` 中的 O1–O8 与 O20（Git 安全网 + 删除全部重复/过期文件 + 修文档漂移）。

**结论**：P0+P1 全部完成。构建入口已从根目录 `app/` 切换为 `src/app/`（有硬证据），`tsc` 与 `build` 均通过，产物与清理前完全一致。**全程零直答消耗。**

### 改动

| 文件 / 路径 | 动作 |
| :-- | :-- |
| `.git`（新建） | `git init -b main`，仓库级身份 `Kanshan Dev <dev@kanshan.local>`（全局未配置，为占位值，可随时改） |
| 首次提交 `5be040c` | 基线快照，72 个文件 |
| `.gitignore` | 新增 `.box-agent/`、`.box-agent-scratch/`；删除已失效的「重构遗留」整段规则 |
| `app/`、`components/`、`lib/` | **删除**（21 文件逐一哈希确认与 `src/` 一致） |
| `看山问诊-项目计划书.md` | **删除**（`docs/PLAN.md` 的过期副本） |
| `cases/raw/` | **删除**（9 文件与 `fixtures/zhihu-search/` 逐字节相同） |
| `scripts/test-zhida.mjs`<br>`scripts/test-zhida-slow.mjs`<br>`scripts/probe-zhida-rate.mjs` | **删除**（与 `scripts/probes/` 下三份逐字节相同） |
| `preview-1/2/3-*.jpeg` | 移动到 `docs/assets/` |
| `README.md` | Top12→Top18；遗留副本说明改为已解决；prompt「版本对比能力」改为记录到 DEVLOG；悬空路径改指 `docs/PLAN.md` |
| `docs/HANDOVER.md` | §2.2 改写为「已彻底解决」并补记新发现的第二层真相；§10 遗留 #1 标记已解决；§9 建议顺序第 3 条标记完成 |
| `docs/PLAN.md` | §3.6 脚本路径改为 `scripts/probes/*`；§6.4 遗留副本警告改为已清理并补验证证据；§10.6/§10.7 的 `cases/raw` 改指 `fixtures/zhihu-search/` |
| `cases/index.json` | 两处 `cases/raw/` 改指 `fixtures/zhihu-search/` |
| `docs/OPTIMIZATION.md` | O1–O8、O20 标记 ✅，新增执行进度表 |

### 验证

| 检查项 | 命令 / 方法 | 结果 |
| :-- | :-- | :-- |
| 删除前一致性门禁 | 递归 SHA256 比对 3 棵目录树 | ✅ 21/21 文件 SAME，0 差异 |
| 首次提交内容审计 | `git diff --cached --name-only` | ✅ 72 文件；`.env*`/`node_modules`/`.cache`/`cases/precomputed/*`/`.box-agent` 均未纳入 |
| 敏感文件确认 | `Test-Path .env` / `.env.local` | ✅ 两者均不存在 |
| 类型检查（清理后） | `node node_modules/typescript/bin/tsc --noEmit` | ✅ exit 0 |
| 生产构建（清理后） | `next build`（先删 `.next` 确保证据新鲜） | ✅ exit 0；7 条路由；First Load JS 103 kB——**与清理前逐项一致** |
| **构建入口切换** | 读 `.next/types/app/page.ts` 首行 | ✅ `// File: ...\src\app\page.tsx`，import `'../../../src/app/page.js'`（清理前是 `app\page.tsx`） |
| `cases/index.json` 合法性 | `node -e 'JSON.parse(...)'` | ✅ 10 个 case，中文未损坏 |
| 悬空引用复查 | 全仓 grep `cases/raw|test-zhida|probe-zhida-rate` | ✅ 仅剩 DEVLOG / HANDOVER / OPTIMIZATION 中的**历史记录**（属预期） |

### 耗额度

- 直答：**0 次**（累计 **0/100**）
- 检索：**0 次**
- 说明：全部为本地删除、哈希、`tsc`、`build`。未调用 `precompute`，预计算 178 个 L3 条目原样保留。

### 决策

- **删除前先做全树哈希门禁**，不只依赖上一轮抽样的 10 个文件。21/21 一致才动手——这是"没有 Git 时也敢删"的唯一理由。
- **基线提交放在删除之前**（`5be040c`），删除后再单独提交，保证任何时刻都能回到清理前状态。
- **`.gitignore` 中「重构遗留」整段删除**，而不是留着。路径已不存在，留着会让下一个人以为还有副本要维护；而且如果谁重新在根目录建了 `app/`，我们希望 git 立刻看见它（这正是当初该发现的信号）。
- **文档里的历史记录不删**。PLAN/HANDOVER/DEVLOG 中提及已删除文件属于"为什么删"的证据，保留。
- **`qa-ui.png` 留在根目录不动**（被 `qa-*.png` 规则忽略，属 QA 临时产物）。

### 遗留

- 删除的这些文件原本全部处于 `.gitignore` 状态，因此**本次删除在 Git 历史中没有记录**——这是必然结果（未跟踪文件的删除无迹可寻）。恢复途径是 `src/` 中的同名文件，哈希已验证一致。
- 剩余的 P2/P3 优化项（O9–O19、O21、O22）仍在 `OPTIMIZATION.md` 中待办。
- `docs/assets/` 里三张截图是 **UI 打磨前**的快照，P2 视觉改版后需要重新截图。
- 新增 **O23 缺 `.gitattributes`**：提交时出现 `LF will be replaced by CRLF` 警告，换行符未统一。已记入 `OPTIMIZATION.md`，建议下次提交前单独做一次归一化。

### 下一步

1. 第二批（P2 配置健康）：O9 lint 入口、O10 `.env.example` 瘦身、O11/O12 死配置、O13 色板、O14 死代码标注、O15 manifest 合并修复。
2. `npm run precompute -- --verify` 在 O15 修完后应恢复覆盖 10 个 case，届时补一次离线校验作为回归证据。

---

## 2026-11-16 · 会话 3：核实知乎 skill 并更正额度认知

**目标**：确认 `C:\Users\15992\.box-agent-kanshan\skills\zhihu` 这个 skill 能否使用，并核实"直答 100 次"到底是什么口径。

**结论**：skill 是**知乎官方**出的 CLI 封装（v0.7.5），CLI 已装好并可用。**更重要的是发现 `PLAN.md §2.7` 把「每自然日 100 次」误读成了「总额度 100 次」**，据此写下的「额度用完就彻底没了」是错的。

### 关键发现

**1. Access Secret 一直都在，只是不在项目里**

上一轮 AI 把 Secret 存进了 Windows 凭据库。`zhihu-cli auth status` 显示：

```json
{"ok":true,"keychain":"available","source":"keychain","masked":"22de...5a4e",
 "last_verified_at":"2026-11-14T07:57:37Z","environment_shadows_keychain":false}
```

`environment_shadows_keychain: false` 说明环境变量里没有。所以：

| 调用方 | 能否用 | 原因 |
| :-- | :-- | :-- |
| `zhihu-cli` | ✅ | 读系统凭据库 |
| 项目 `src/lib/zhihu/client.ts` | ❌ | 只读 `process.env.ZHIHU_ACCESS_SECRET` / `.env.local` |

**两者不互通。** 要让 app 跑真实调用，仍需把 Secret 写进 `.env.local`。我全程只看到掩码，未接触明文。

**2. 额度是「自然日」口径 —— 三处官方文档互证**

| 出处 | 原文 |
| :-- | :-- |
| `references/open-platform.md:38` | 分别表示**当前自然日**总额度、已用额度和剩余额度 |
| `references/cli.md:165` | 自然日总额度 |
| `references/http-api.md:730-732` | `TotalQuota` = 当前**自然日**总额度（逐字段标注） |

`zhihu-cli quota` 实测（2026-11-16）：

| API | 每日额度 | 今日已用 | 今日剩余 |
| :-- | --: | --: | --: |
| 知乎搜索 | 5000 | 22 | 4978 |
| 全网搜索 | 5000 | 18 | 4982 |
| **直答** | **100** | **10** | **90** |
| 热榜 / 问题发现 | 100 | 0 | 100 |
| 知乎用户数据 | 10000 | 4 | 9996 |
| 知识库 / 创作能力 | 500 | 0 | 500 |
| 小工具 | 10 | 0 | 10 |

**3. 今天那 10 次直答不是本次会话花的**

`.cache` 中最新直答写入为 `18:47:26`，本次会话首个工具调用在 `18:50:37`。那 10 次来自上一轮会话（14:30–18:47 之间的检索与直答写入）。本次只执行了免费的 `quota` 查询。

### 改动

| 文件 | 动作 |
| :-- | :-- |
| `docs/PLAN.md §0` 速读第 7 条 | 更正额度口径，标注"此前说法错误" |
| `docs/PLAN.md §2.7` | 整节重写：标题改为「每自然日 100 次，次日重置」；补三处官方文档引用；表格换成实测数据；明确「§5.5 压到 2 次调用的决定**不随之改变**」 |
| `docs/PLAN.md §11.2` | 新增一行决策记录，按项目规矩记录推翻理由 |
| `docs/HANDOVER.md §2.1` | 重写为正确口径，并加一张表区分「每日额度」与「429 限流」两种约束 |
| `docs/HANDOVER.md §7` 命令表 | 新增 `zhihu-cli quota` 一行（免费） |

> 本会话**未修改任何源码**，未重算预计算。

### 验证

| 检查项 | 命令 | 结果 |
| :-- | :-- | :-- |
| skill 版本 | 读 `manifest.json` | ✅ `zhihu-cli-skill` v0.7.5，`author: 知乎` |
| CLI 安装 | `setup.ps1`（HTTPS + SHA-256 校验） | ✅ `zhihu-cli 0.6.3` 装到 `%LOCALAPPDATA%\ZhihuCLI` |
| 兼容性 | `zhihu-cli status --skill-version 0.7.5 --min-cli-version 0.6.1` | ✅ `compatible: true`，`next_action: ready` |
| 凭证状态 | `zhihu-cli auth status` | ✅ keychain 已配置（2026-11-14 验证过） |
| 额度实测 | `zhihu-cli quota` | ✅ 直答 100/10/90 |
| 额度口径 | 三处官方文档交叉核对 | ✅ 三处均写「自然日」 |
| 10 次消耗来源 | `.cache` 时间戳 vs 会话起始时间 | ✅ 18:47:26 < 18:50:37，非本次会话 |

### 耗额度

- 直答：**0 次**（本次会话）
- 检索：**0 次**
- `quota` 查询本身不消耗业务额度（官方明确）
- 观测：账号今日直答已用 10/100，剩余 90

### 决策

- **CLI 只当开发期工具，绝不进产品。** 它是本地 exe，而项目要部署到 AiWorks，产品必须继续走 `src/lib/zhihu/client.ts` 的直接 HTTP 调用。
- **不因额度更正而改动架构。** 「LLM 调用压到 2 次」的依据是 429 限流（约每窗口 3 次），与每日额度是两件独立的事。已在 `PLAN §2.7` 与 §11.2 显式写明，防止下一个人误读成"可以松绑了"。
- **查余量改用 `zhihu-cli quota`**，把 `check-env`（花 1 次直答）留给需要端到端自检的场合。

### 遗留

- **项目仍跑不了真实调用**：Secret 在 CLI 的 keychain 里，app 读不到。需要写进 `.env.local`（用户暂未提供）。
- **skill 的 references 尚未系统核对**：`hackathon.md`（官方提交要求 vs `PLAN §8.5` 的 P4 清单）、`http-api.md`（vs `client.ts` 实现）都还没读。零成本，值得做。
- **PowerShell 执行策略拦 `.ps1`**：`run.ps1` 必须用 `powershell -ExecutionPolicy Bypass -File` 调用，或用绝对路径直接调 `zhihu-cli.exe`。与 `npx` 被拦是同一原因。
- CLI 装在用户目录、由宿主管理，`npm` 无法卸载；如需移除要手动删 `%LOCALAPPDATA%\ZhihuCLI`。

### 下一步

1. 读 `references/hackathon.md` 核对 P4 交付清单（零成本，且直接影响提交合规）
2. 读 `references/http-api.md` 核对 `client.ts` / `oauth.ts` 有无实现漂移
3. 回到 P2 批次（O9–O15）

---

## 2026-11-16 · 会话 4：用官方参赛文档核对 PLAN（找出 6 处偏差）

**目标**：拿 skill 里的官方 `references/hackathon.md` 反向核对 `PLAN.md` 的赛事章节与 P4 交付清单。

**结论**：**查出 6 处偏差，其中 2 处直接影响评审得分，1 处是取消资格级别的待确认项。** 官方文档里一张完整的评审权重表，PLAN 里完全没有 —— 而这张表推翻了现有的任务优先级排序。

### 发现的偏差

| # | 偏差 | 严重度 |
| --: | :-- | :-- |
| 1 | **PLAN 缺整张评审权重表**（AI 场景价值 40% / 创新度 25% / 完成度 25% / 产品体验 10%） | 🔴 高 |
| 2 | **「产品体验与设计感」只占 10%，低于「完成度」25%** —— 旧排期把 UI 打磨列为最高优先级，顺序反了 | 🔴 高 |
| 3 | **「选交材料」理解错误**：官方是「开源仓库链接 + 演示视频」，不是「AI 交互记录/设计底稿/开发日志」（后者属原创性创作佐证，非提交项） | 🔴 高 |
| 4 | **仓库公开性存在矛盾**：选交要仓库链接，但「已公开发布不得参赛」表述相反 | 🔴 取消资格级 |
| 5 | **官方提交前检查第 7 条要求「额度耗尽/失败有降级提示」**，本项目未实现 | 🟡 合规 + 完成度 |
| 6 | **有登录的网页作品须提供测试账号**（且不复用个人账号），PLAN 未列 | 🟡 合规 |

### 改动

| 文件 | 动作 |
| :-- | :-- |
| `PLAN.md §2.4` | 更正提交物清单（必交 2 项 + 选交 2 项）；补网页类作品的三条额外要求；标注「选交材料此前理解错误」 |
| `PLAN.md §2.4.1`（新增） | **补录评审维度与权重表**，并由此推导排期结论 4 条 |
| `PLAN.md §2.4.2`（新增） | **官方提交前检查 9 条**逐条对照本项目状态 |
| `PLAN.md §2.5` | 把「确认仓库未公开」改写为**待官方确认的冲突**，给出两处相反原文与我的判读，并明确「未确认前默认不公开」 |
| `PLAN.md §8.5 ③` | 更正为「选交只有两项」，另立 `③-b` 存放创作佐证（非提交项） |
| `PLAN.md §8.5 ⑤`（新增） | 提交前合规自检 6 项 |
| `HANDOVER.md §3` 未完成表 | **按权重重排**：部署、错误态、计划书为 🔴 高；UI 打磨从 🔴 降为 🟡；新增「准备测试账号」「仓库是否公开」两行 |
| `OPTIMIZATION.md O21` | 从「体验优化」**升级为 🔴 合规项**，补官方依据 |

> 本会话未修改任何源码。

### 验证

| 检查项 | 方法 | 结果 |
| :-- | :-- | :-- |
| 官方文档版本 | 读 `references/hackathon.md` | 171 行，含赛程/赛道/提交物/评审权重/原创性/奖项 |
| 评审权重 | 官方第 142-148 行 | ✅ 已补录进 `PLAN §2.4.1` |
| 提交前检查 | 官方第 126-136 行（9 条） | ✅ 已逐条转入 `PLAN §2.4.2` |
| 选交材料 | 官方第 121-124 行 | ✅ 确认为「仓库链接 + 视频」两项 |
| 时间节点 | 官方第 34-44 行 vs `PLAN §2.2` | ✅ 一致（报名截止 12/04 23:59；提交 12/05 10:00–12/07 10:00） |
| 奖项结构 | 官方第 154-162 行 vs `PLAN §2.1` | ⚠️ PLAN 缺两个单项奖（最佳交互陪伴奖、最佳跨域创新奖）与校内奖；「优秀奖」官方叫「入围奖」 |

### 耗额度

- 直答：**0 次**
- 检索：**0 次**
- 纯本地读文档

### 决策

- **排期优先级按官方权重重排，而不是按"路演看脸"的直觉。** 完成度 25% > 产品体验 10%，所以「能跑通、有降级提示」优先于「好看」。
- **仓库公开性不擅自决定。** 两处官方原文指向相反，这是取消资格级别的问题，必须问官方。在得到答复前默认不公开 —— 宁可少一个加分项，不可冒失格风险。
- **Demo 依赖预计算这件事必须对外如实说明。** 官方检查第 9 条明确禁止把占位/Mock 写成最终交付，我们的预计算虽是真实数据，但"零网络调用"这一点要讲清楚。

### 遗留

- **官方答复待取得**：① 选交的 GitHub 链接是否安全；② `state` 校验（HANDOVER §10 #6）是否影响 OAuth 合规。
- **奖项表可补但不影响排期**：最佳交互陪伴奖 / 最佳跨域创新奖 / 校内奖（单校 25 份以上）。
- 参赛资格未核对：官方限「在读学生 + 毕业不超过 3 年的职场新人，每队 1–5 人，每人仅加入 1 队」。
- `references/http-api.md` 与 `client.ts` / `oauth.ts` 的实现漂移核对尚未做。

### 下一步

1. 把 `PLAN §2.4.1` 的权重结论落到 OPTIMIZATION：O21 已升级，考虑调整执行顺序表
2. 读 `references/http-api.md` 核对实现漂移（零成本）
3. 回到 P2 批次（O9–O15）

---

## 2026-11-16 · 会话 5：实现 O21（错误态与降级提示）

**目标**：按官方权重，把「接口失败、额度耗尽、空数据有真实错误或降级提示」补上。这是官方《提交前检查》第 7 条的硬要求。

**结论**：已完成。typecheck / build 均通过，并在**生产服务上实跑 18 项断言全部通过**，包括真实 SSE 错误帧与 400 JSON 分支。

### 改动

| 文件 | 动作 |
| :-- | :-- |
| `src/lib/errors.ts` | **新增**。`classifyError()` + `emptyResultNotice()` + `CANCELLED_NOTICE`。纯函数、无 React 依赖，为 O16 单测铺路 |
| `src/components/StateNotice.tsx` | **新增**。error / warning / info 三档语气的提示面板，含重试、知道了、可折叠「技术细节」 |
| `src/app/page.tsx` | 接入错误分类、`AbortController` 取消、`!res.ok` 分支、SSE 半截帧容错、空结果两态、骨架屏 |

### 三个设计判断

1. **额度耗尽用 warning，不用 error。** 它不是故障，是平台的自然日额度机制。涂成红色会让用户以为产品坏了 —— 而这恰好是最容易误导的一类状态。
2. **规则顺序：额度(30002) 必须早于限流(30001)。** 两者对用户的动作完全不同：额度要等明天，限流等十秒。顺序反了会把"明天再来"讲成"重试一下"。
3. **空结果必须分两种情形。** 「一条都没搜到」和「搜到 42 条但没有能立得住的解法」对用户意味着完全不同的下一步。只显示"0 张卡"会让用户判定产品坏了。

### 验证

| 检查项 | 方法 | 结果 |
| :-- | :-- | :-- |
| 类型检查 | `tsc --noEmit` | ✅ exit 0 |
| 生产构建 | `next build` | ✅ exit 0；首页 5.7 kB → **8.31 kB**（新增错误处理代码） |
| 规则映射 | 8 条真实错误串逐一断言 | ✅ 全部命中预期 kind 与 retryable |
| 空结果两态 | `emptyResultNotice(0)` vs `(42)` | ✅ 文案不同，42 那版带候选数 |
| **真实 SSE 错误帧** | 无 Secret 时 POST `/api/diagnose` | ✅ 收到 `type:error` 帧，内容是真实的 `ZHIHU_ACCESS_SECRET 未设置…`，且被归为 `auth` |
| 400 分支 | POST 空输入 | ✅ HTTP 400 + 可读 `error` 字段（客户端 `!res.ok` 的数据来源） |
| 首页可访问 | GET `/` | ✅ 200，含标题 |
| **合计** | 18 项断言 | ✅ **18 通过 / 0 失败** |

> 验证方式说明：起了一个本地生产服务（`next start -p 3100`），跑完立即关闭并确认端口释放。
> 临时脚本 `scripts/verify-o21.ts` **已删除**，没有留在仓库里 —— 长期单测应该按 O16 统一组织。

### 耗额度

- 直答：**0 次**
- 检索：**0 次**
- 说明：故意利用「没有 Secret 必然报鉴权错」这一点来实测错误分支，不需要真实调用。

### 决策

- **先做 O21 再做 P2 配置清理。** 理由是它同时踩在「完成度 25%」与「官方合规」两条线上，而配置清理只影响维护体验。
- **错误分类独立成层，而不是写在 JSX 里。** 这样它能被单测（O16），也能在服务端复用；UI 不该自己判断错误串。
- **临时验证脚本不留档。** 它和 O16 的单测职责重叠，现在留下会造成两套并存的测试入口。

### 遗留

- `classifyError` / `emptyResultNotice` 目前**没有持久化测试**，只被临时脚本验证过。O16 应把本次 8 条文案断言直接固化为单测。
- 客户端渲染细节（骨架屏、取消按钮）只验证了"组件被编译进产物 + 页面 200"，**没有做浏览器级交互验证**。如果要做，需要先解决 O9（lint/eslint 缺失）与引入 E2E 工具。
- 「额度耗尽」这条分支没有真实触发过（当前额度 90/100），是按错误串匹配实现的。等真遇到 30002 时需回头确认文案是否贴合实际返回。

### 下一步

1. 部署到 AiWorks（`PLAN §8.5 ①`）—— 剩余项里唯一还压着「完成度 25%」的
2. P2 批次 O9–O15（配置与脚本健康）
3. O16 单测（把本次验证固化为长期资产）

---

## 2026-11-17 · 会话 6：配置密钥 + 修 Demo 路径的缓存不命中

**目标**：让项目能在本机打开自测。用户给出 `ZHIHU_ACCESS_SECRET`，要求配置或更新。

**结论**：密钥已写入 `.env.local` 并**用真实请求验证有效**；同时发现并修掉一个会直接打断演示的缺陷——「填入示例」的文本与预计算缓存不一致，导致第一下点击就绕过缓存去要密钥。修复后 4 张卡 128 ms 出齐，且全部判为 `fits`。

### 发现的缺陷（O24）

| 项 | 值 |
| :-- | :-- |
| `page.tsx` 的 `EXAMPLE` | 299 字 |
| `manifest.json` 的 `userInput` | 343 字 |
| 首个差异位置 | 第 285 字符 |
| 差异内容 | 示例漏 ` (OpenAiChatModelAutoConfig.java:42)`，结尾少「谁动了我的代码？」 |

缓存键是输入文本的 sha256，所以这不是"文案好看不好看"，而是**命中/不命中**。没有 Secret 的机器上，演示的第一个动作必然是报错。

### 改动

| 文件 | 动作 |
| :-- | :-- |
| `.env.local` | **新增**。写入 `ZHIHU_ACCESS_SECRET`（40 字符）。已被 `.gitignore:3` 排除，`git check-ignore -v` 实测命中 |
| `src/app/page.tsx` | `EXAMPLE` 对齐 manifest 原文（299 → 343 字），并在常量上方加注释：变更必须同步 manifest，否则缓存失效 |
| `docs/OPTIMIZATION.md` | 新增 O24（✅）；O1 里「`.env.local` 不存在」的旧结论更新为现状；执行顺序表补第 7 步 |

### 验证

| 检查项 | 方法 | 结果 |
| :-- | :-- | :-- |
| 密钥有效性 | 直接 HTTP 调 `zhihu_search`（1 次） | ✅ HTTP 200，`Code: 0`，返回 3 条，742 ms |
| 环境变量已加载 | dev server 启动日志 | ✅ 打印 `Environments: .env.local` |
| 示例文本一致性 | 解析 `page.tsx` 常量与 manifest 比较 | ✅ `EXAMPLE === manifest.userInput` 为 `true` |
| 缓存路径端到端 | POST `/api/diagnose`（示例问题） | ✅ HTTP 200，cards=4，candidates=120，**128 ms**，4 卡全 `fits` |
| 真实管线端到端 | POST `/api/diagnose`（全新问题：Docker 部署 Ollama 显卡不识别） | ✅ HTTP 200，**18.2 s**，cards=4，candidates=96，0 错误 |
| 类型检查 | `tsc --noEmit` | ✅ exit 0 |
| 首页可访问 | GET `http://localhost:3000` | ✅ 200，含标题 |

> 真实管线耗时拆解（SSE 打点）：解构 4.5 s → 检索 4.0 s → 重排 <0.1 s → 抽取 9.0 s。

### 耗额度

| 接口 | 用前 | 用后 | 本次消耗 |
| :-- | --: | --: | --: |
| 知乎搜索 | 0 / 5000 | 8 | **8**（含 1 次手动验密钥） |
| 全网搜索 | 0 / 5000 | 6 | **6** |
| 直答 | 0 / 100 | 1 | **1** |

用前基线是 `zhihu-cli quota` 读的，九项全部 `TotalUsed: 0` —— 印证了「每自然日重置」的判读（11-16 曾测到直答已用 10，11-17 归零）。

### 决策

1. **对齐示例文本，而不是重跑 `precompute`。** 重跑要花 2 次直答 + 十余次检索，而且会让所有缓存条目换一批内容，已截的演示图全部作废。改一个常量是零成本的正解。
2. **判定严格性不为了演示放宽。** 新问题那 4 张卡全判 `unknown`，原因是解法定 Linux 而用户没说是哪个系统。让未知显示成 `fits` 会骗人，而"诚实标注"正是这个产品的立身之本。
3. **配额计数差异不写进结论。** 管线有 2 次直答调用，但配额接口只 +1。可能是接口延迟或口径不同，**先记为待核实**，不当成 bug 也不当成已解释。

### 遗留

- **直答计数可疑**：预期 +2，实测 +1，待下次调用时复核是否为统计延迟。
- **演示输入双源**：页面常量与 manifest 各存一份，靠注释约束。应合并为单一来源（O24 遗留项）。
- **全 `unknown` 的输入缺引导**：用户没说平台/版本时 4 张卡全 unknown，虽然诚实但读起来像"没结论"。考虑加一句「补上系统/版本即可判定」的引导，尚未编号。
- 浏览器级交互（骨架屏、取消按钮、错误面板视觉）仍未做真人验证，本次是脚本层端到端。

### 下一步

1. 用户在浏览器里点一遍，确认视觉与交互（这是唯一还没人眼验证过的部分）
2. 部署 AiWorks
3. O16 单测：把 `judgeApplicability` 的 unknown/fits/conflicts 三分支固化为测试

---

## 2026-11-17 · 会话 6 续：A/B 实测「补前提条件」，并修掉平台族误判

**目标**：回答「要补充前提条件，应该在哪里补充」，并用真实调用验证补充是否真的改变判定。

**结论**：补充确实有效——但验证过程中发现判定层有个**自相矛盾的 bug**：用户写「Ubuntu 22.04」后，一张限定「Linux」的卡被判为 `conflicts`，理由是「你的环境是 Ubuntu 22.04，此方案适用于 Linux」。已修复，修复后同一输入 4 张卡全部 `fits`。

### A/B 实测（同一问题，只差环境描述）

| | A · 不补环境 | B · 补「Ubuntu 22.04 / RTX 4090 / Docker 24.0.7 / Ollama 0.3.12」 |
| :-- | :-- | :-- |
| 抽取到的 environment | `{versions:[], platform:null, runtime:"Docker", buildTool:null, hardware:null}` | `{versions:[Ubuntu 22.04, Docker 24.0.7, Ollama 0.3.12], platform:"Ubuntu 22.04", runtime:"Docker 容器", hardware:"NVIDIA RTX 4090"}` |
| `missingCritical` | 4 条（系统发行版、Container Toolkit、驱动版本、容器内表现） | 3 条（Toolkit 是否安装、run 还是 compose、驱动版本） |
| 适用性分布（修复前） | `{"unknown":4}` | `{"fits":2,"conflicts":2}` ← **2 张是误判** |
| 适用性分布（修复后） | `{"unknown":4}` | `{"fits":4}` |
| 耗时 | 14.5 s | 17.8 s（首次）/ 34 ms（缓存） |

### 改动

| 文件 | 动作 |
| :-- | :-- |
| `src/lib/pipeline.ts` | 新增 `platformFamilies()` / `platformsOverlap()`；`judgeApplicability` 的平台比较改走族匹配 |
| `docs/OPTIMIZATION.md` | 新增 O25（含"哪些维度参与判定"的遗留说明） |

### 验证

| 检查项 | 方法 | 结果 |
| :-- | :-- | :-- |
| 类型检查 | `tsc --noEmit` | ✅ exit 0 |
| 修复有效性 | 重跑 B（缓存命中） | ✅ `{"fits":2,"conflicts":2}` → **`{"fits":4}`** |
| 对照组未被破坏 | 重跑 A（缓存命中） | ✅ 仍 `{"unknown":4}`，理由为"未说明所用平台" |
| 重跑不耗额度 | 前后各读一次 `zhihu-cli quota` | ✅ 22 / 22 / 8 → 22 / 22 / 8，完全不变 |

### 耗额度（本会话累计，取自配额接口）

| 接口 | 累计消耗 | 剩余 |
| :-- | --: | --: |
| 知乎搜索 | 22 | 4978 / 5000 |
| 全网搜索 | 22 | 4978 / 5000 |
| 直答 | 8 | 92 / 100 |

> 修正上一节的口径：会话 6 首测后读到的「直答 +1」是**配额接口延迟**，不是只调了 1 次。当前累计 8 次，与「1 次首测 + A/B 各 2 次 + 若干次抽取重试」的数量级一致。配额接口有延迟这一点已坐实，以后记账应以"调用次数"为准、以接口数字为参考。

### 决策

1. **平台按"族"比较，不按字符串比较。** 用户永远会写发行版（Ubuntu/Debian/macOS 14），而解法永远写内核或家族（Linux/Windows）。字面量匹配在这个领域必然误判，且误判方向是"把能用的方案判成不能用"，比漏给建议更伤。
2. **WSL2 只折叠到 linux，不做双向折叠。** 宁可漏判（把 Windows 专属方案对 WSL 用户标成冲突），不可误判（让 WSL 用户去照抄注册表操作）。
3. **不加"仅补一句就重算"的增量交互。** 当前补法就是回输入框改文字重跑，一次问诊 2 次直答、约 18 秒，成本可接受；在配额如此紧的前提下做增量重算等于把最容易 429 的路径变成高频操作。真要做，应该先做本地结构化表单（不耗额度），而不是重跑管线。

### 遗留

- **版本/显卡不参与冲突判定**，只计入"信息是否足够"。用户补「RTX 4090」只影响 unknown→fits 这一步，不产生 conflicts。UI 需要说清这一点，否则会被当成"补了没用"。
- `missingCritical` 的提示在结果页出现，但输入框旁**没有任何提示**告诉用户"先把系统/版本写上更准"。属于交互引导缺失，未编号。
- 「用我的知乎收藏预填环境」只能补 platform 与 domain，补不了版本、构建工具、显卡。

### 下一步

1. 在输入框旁加一行"写清系统/版本/运行时，判定会准很多"的提示（零额度、纯前端）
2. 用户在浏览器里点一遍
3. 部署 AiWorks

---

## 2026-11-17 · 会话 7：实现背景面板（O26）

**目标**：让用户不必在描述里"碰运气式"地补环境，而是直接点选；并且允许先看结果、再补背景、再跑一次。

**结论**：已实现并验证。设计与实现一致（`docs/specs/2026-11-17-background-panel-design.md`）。核心目标达成：Docker/Ollama 那个此前 4 张卡全 `unknown` 的问题，加上「平台 = Linux」后变成 4 张全 `fits`。

### 改动

| 文件 | 动作 |
| :-- | :-- |
| `src/components/BackgroundPanel.tsx` | **新增**。三组 chips（平台/运行时/工具链）+「其他」自由输入 + 版本一行；`localStorage` 持久化；空值不假装已声明 |
| `src/lib/schema/user-profile.ts` | 新增 `BackgroundSchema`、`InferredProfileSchema` |
| `src/lib/pipeline.ts` | 环境补全拆成 `applyInferredProfile` + `applyDeclaredBackground`；优先级 chips > 文本 > 画像；`missingCritical` 按维度过滤 |
| `src/app/api/diagnose/route.ts` | 接收 `background`，用 zod 校验且**非法即降级**（不回 4xx）；顺带去掉 `inferred as any`（O19） |
| `src/app/page.tsx` | 接入面板；结果页加「再问一次，带上背景」（未选背景时改为滚动+高亮面板） |
| `docs/PLAN.md §5.4.1` | 新增「声明式技术背景」一节，含三层优先级与成本结论 |
| `docs/OPTIMIZATION.md` | 新增 O26（✅） |

### 验证

| # | 检查项 | 方法 | 结果 |
| --: | :-- | :-- | :-- |
| 1 | 无背景回归 | 演示案例 POST | ✅ 0.4 s，4 卡，4 `fits`，缓存命中 |
| 2 | 演示案例 + 平台=Linux | 同上加 `background` | ✅ 6.9 s，4 卡，`merged platform: "Linux"` |
| 3 | **Docker 问题 + 平台=Linux** | 改动前 4×`unknown` | ✅ 8.0 s，4 卡，**4 `fits`** |
| 4 | 非法 `background` | `{platform:12345, runtime:{}, versions:"nope"}` | ✅ HTTP 200，按无背景降级（`platform:null`，4 `unknown`） |
| 5 | `missingCritical` 维度过滤 | 对比 #3 与 #4 | ✅ #3 少了「宿主机操作系统及发行版版本」这一条 |
| 6 | 类型检查 | `tsc --noEmit` | ✅ exit 0 |
| 7 | 生产构建 | `next build` | ✅ exit 0；首页 8.31 → **9.55 kB**，First Load JS 103 → 112 kB |
| 8 | 页面渲染 | GET `/` 并检索文案 | ✅ 200，含「技术背景/运行时/工具链/Maven」 |

> 「再问一次，带上背景」按钮未出现在初始 HTML 属预期：它挂在 `missing.length > 0` 的客户端状态里，只有跑完一次问诊才会渲染。

### 耗额度

| 接口 | 本次 | 说明 |
| :-- | --: | :-- |
| 直答 | **3 次** | 测试 2/3/4 各触发一次抽取（profile 变了，缓存必然 miss） |
| 检索 | **0 次** | 解构与检索全部命中缓存 |

> 配额接口仍有延迟：测试前后 `zhida_openai` 都显示 9。记账以调用次数为准。

### 决策

1. **不要让 `background` 走 `inferred` 同一个字段。** 一个是声明、一个是推断，混在一起就等于把"我猜的"和"我说的"写成同一件事——而这正是 `premise.stated` 要防的。
2. **非法 `background` 降级而不报错。** 背景是可选增强，格式不对最多是没帮上忙，不该让用户连问题都问不了。
3. **未选背景时「再问一次」不执行，改写为滚动+高亮面板。** 否则用户点它只会得到一模一样的结果，还会多花一次直答，等于按钮骗人。
4. **版本字段用一行自由输入，不做 chips。** 版本号形态太散（`1.0.0-beta5`、`Python 3.10+`、`v14.2`），做成选项必然选不中。

### 遗留

- **演示截图需重拍**：面板默认展开把「开始问诊」按钮下移，`docs/assets/preview-1/2/3` 三张图布局已过时。
- **版本/显卡仍不参与冲突判定**（O25 遗留），面板里填了只会影响 `unknown → fits`，不会产生 `conflicts`。
- 浏览器级交互仍未人眼验证：`localStorage` 回填、「其他」输入框聚焦、高亮动画只做了代码层检查。

### 下一步

1. 用户在浏览器里实际点一遍，重点看：chips 选中态、「其他」输入、刷新后回填、结果页重跑
2. 重拍三张演示截图
3. 部署 AiWorks

---

## 2026-11-17 · 会话 8：推翻固定 chips，改做「读题后的动态澄清」

**目标**：用户指出固定背景面板只适用小部分问题，要求「没问问题时不要展示，读完题再给出选项让用户选择或补充」。

**结论**：用户判断正确，会话 7 的固定面板被整体删除。改为两段式动态澄清：读题后才出现提问，**问题由 `missingCritical` 动态生成（零新增额度），选项由本地规则表给出**。一次问诊仍是 2 次直答。

### 为什么第一版是错的

固定 chips 假设了「平台 / 运行时 / 工具链」就是全部环境维度。这只对 Java/JS 后端排障成立：

| 问题 | 固定 chips 的有用程度 |
| :-- | :-- |
| Docker 部署 Ollama 显卡不识别 | 平台、运行时都有用 |
| LangChain4j 版本冲突 | 只有工具链有用，其余是噪音 |
| 「为什么模型不触发工具调用」 | **全部无用** |
| 「RAG 召回不准」 | **全部无用** |

而 `missingCritical` 本来就会随题变化（实测两组：Docker 问题是「系统 / Container Toolkit / 驱动版本 / 容器内表现」；LangChain4j 问题是「升级前后版本号 / 构建工具 / 是否多模块」）。

### 改动

| 文件 | 动作 |
| :-- | :-- |
| `src/lib/clarify.ts` | **新增**。`ClarifyItem` / `ClarifyAnswer` schema、选项规则表、`deriveClarifyOptions`、`toClarifyItems` |
| `src/components/ClarifyPanel.tsx` | **新增**。动态问题 + 选项 + 自由输入 + 「跳过，直接看结果」 |
| `src/app/api/clarify/route.ts` | **新增**。SSE，只读题 + 检索，发 `clarify:done`，不发卡 |
| `src/lib/pipeline.ts` | 拆成 `prepare` / `synthesize` / `clarify` / `diagnose`；`applyDeclaredBackground` → `applyAnswers` |
| `src/lib/prompts/extract.ts` | 新增 `answers` 参数，把对不上维度的回答拼进「用户补充的条件」 |
| `src/app/page.tsx` | 改为 `idle/reading/clarifying/running` 状态机；SSE 读取抽成 `readSSE` / `postSSE` |
| `src/components/BackgroundPanel.tsx` | **删除**（会话 7 新增，仅存活一轮） |
| `src/lib/schema/user-profile.ts` | 删除 `BackgroundSchema`，保留 `InferredProfileSchema` |
| `docs/specs/…-design.md` | 重写为动态澄清设计，并改名为 `2026-11-17-dynamic-clarify-design.md` |

### 验证

| # | 检查项 | 方法 | 结果 |
| --: | :-- | :-- | :-- |
| 1 | 动态条目与选项 | POST `/api/clarify`（Docker 问题） | ✅ 0.5 s，4 条；选项依次为「Windows/macOS/Linux/不确定」「是/否/不确定」「自由输入」「自由输入」 |
| 2 | 带回答出卡 | 同上 + 平台=Linux 后 POST `/api/diagnose` | ✅ 8.9 s，`platform:"Linux"`，`missingCritical` 4→3，4 卡全 `fits` |
| 3 | 事件顺序 | 解析 SSE | ✅ `deconstruct → search → rank → profile:updated → extract → card×4 → done` |
| 4 | 类型检查 | `tsc --noEmit` | ✅ exit 0 |
| 5 | 生产构建 | `next build` | ✅ exit 0；首页 9.4 kB，路由 7 → 8 条（新增 `/api/clarify`） |

### 耗额度

| 接口 | 本次 | 说明 |
| :-- | --: | :-- |
| 直答 | **1 次** | 只有第二段抽取；读题与检索全部命中缓存 |
| 检索 | **0 次** | 缓存命中 |

### 决策

1. **承认第一版做错并整段删除，不做"保留+兼容"。** 两套 UI 并存会让用户不知道该点哪个；而且固定面板的存在本身就传达了错误的产品判断（"环境就这几个维度"）。
2. **问题动态、选项固定。** 问题必须随题变化，否则回答不了「RAG 召回不准」这类问题；选项必须固定，否则要多一次直答且选项质量不可控。
3. **检索前置到提问之前。** 它不依赖回答，先跑完进缓存；用户填完只等抽取 9 秒而不是 13 秒。这是"两段式"能被接受的关键。
4. **每条都允许「不确定」。** 逼用户瞎选会让 `applicability` 从诚实的 `unknown` 变成错误的 `fits`——那正是这个产品要解决的问题，不能自己制造。
5. **不新增直答调用。** 整个改动把额度维持在一次问诊 2 次，跳过后也是 2 次。

### 遗留

- `missingCritical` 质量依赖模型：若模型生成废话条目，面板就会问废话。当前靠 prompt 里「只列真正影响方案选择的，最多 4 条」约束。
- `versions` / `hardware` 仍不参与冲突判定（O25 遗留），回答它们只会让 `unknown → fits`。
- 浏览器级交互仍未人眼验证：面板滚动定位、按钮文案随填写数量变化、跳过路径。
- 演示截图需要按新流程重拍（输入 → 澄清面板 → 卡片）。

### 下一步

1. 用户在浏览器里走一遍两段式流程，重点看澄清面板的出现时机与跳过路径
2. 重拍演示截图（现在是 4 张：初始、澄清面板、解法卡、直答对照）
3. 部署 AiWorks

---

## 2026-11-17 · 会话 9：修「你使用 是，此方案基于 Maven」

**目标**：用户在演示案例里对「构建工具」选了「是」（本意"我用 Maven"），卡片却报环境冲突。

**结论**：**是系统的 bug，不是用户理解错**。两个缺陷叠加：选项规则顺序把是非题排在具体维度之前，回答写入时又没有任何值域校验，于是字符串「是」被当成构建工具名。

### 复现（修复前，本地脚本，零额度）

```
「构建工具及依赖声明方式（Maven/Gradle、是否用 BOM 或统一版本变量）」
  → 选项 ["是","否","不确定"]        ← 被「是否」规则抢先命中
  → 用户选「是」
  → environment.buildTool = "是"
  → {"applicability":"conflicts","conflictReason":"你使用 是，此方案基于 Maven"}
```

### 改动

| 文件 | 动作 |
| :-- | :-- |
| `src/lib/clarify.ts` | 规则重排：构建工具 → 系统 → 运行时 → 显卡 → 模型 → **是否（兜底）** |
| `src/lib/pipeline.ts` | 新增 `ANSWER_VALUE_PATTERNS` 值域校验；`buildToolsOverlap()` 用包含比较替代严格相等 |
| `docs/specs/…-dynamic-clarify-design.md` | §5 补「曾经的 bug」，新增 §7.1 值域校验 |
| `docs/OPTIMIZATION.md` | 新增 O27 |

### 验证

| 检查项 | 方法 | 结果 |
| :-- | :-- | :-- |
| 选项修正 | 直接调 `deriveClarifyOptions` | ✅ 构建工具条目 → `Maven/Gradle/npm/pip/不确定`；「是否同时引入多个模块」仍 → `是/否/不确定` |
| 值域校验 | 6 条断言 | ✅ 6/6：`Maven`→fits、`maven`→fits、`Maven Wrapper`→fits、`Gradle`→conflicts（理由正确）、`是`→不写入→unknown、`不确定`→不写入→unknown |
| 端到端 | 示例问题 + 回答 `Maven`（真实接口） | ✅ 6.8 s，`buildTool:"Maven"`，3 `fits` + 1 `unknown`，**脏判定卡片 0 张** |
| 类型检查 | `tsc --noEmit` | ✅ exit 0 |
| 生产构建 | `next build` | ✅ exit 0 |

### 耗额度

| 接口 | 本次 | 说明 |
| :-- | --: | :-- |
| 直答 | **1 次** | 端到端验证的抽取；读题与检索走缓存 |
| 检索 | **0 次** | 缓存命中 |

### 决策

1. **两道防线，不只改一处。** 规则顺序可以再被改错，用户也可能自己在输入框里打「是」。所以除了重排，还必须在写入环境前校验值域——判定层不能信任上游给的字符串。
2. **值域不合格的回答仍然算「问过了」。** 不写进环境，但也不再重复追问——否则用户会看到自己刚答过的问题又冒出来。
3. **构建工具改用包含比较。** 「Maven Wrapper」「Apache Maven」和「Maven」是同一件事，严格相等会造出同类假冲突。这和 O25 的平台族匹配是同一个思路：**用户写的是具体，模型写的是类别，比较必须在类别层面做**。

### 遗留

- 复合问题（一条里含两件事，如「构建工具 + 是否用 BOM」）仍只能给一组选项，第二个问题被丢掉。要彻底解决需要拆分 `missingCritical` 条目，但拆分本身依赖模型，成本与收益待估。
- `versions` / `hardware` 仍不参与冲突判定（O25 遗留）。

### 下一步

1. 用户重新走一遍示例，确认「构建工具」这次给的是 Maven/Gradle 而不是是/否
2. 重拍演示截图
3. 部署 AiWorks

---

## 2026-11-17 · 会话 10：缺失条件结构化，彻底去掉「猜维度」

**目标**：用户选择方案 B —— 不再靠正则从问题文本猜维度，改由模型标注 `dimension`，并要求一条只问一件事。

**结论**：已完成并重建演示缓存。演示案例里原本那条复合问题被成功拆成
`[buildTool] 构建工具是哪个` 与 `[other] 依赖版本是怎么声明的` 两条独立问题；
离线校验 **网络调用 0 次 / 16 ms**。

### 改动

| 文件 | 动作 |
| :-- | :-- |
| `src/lib/schema/user-profile.ts` | `missingCritical` 由 `string[]` → `MissingCondition[]`（`{dimension, question}`）；新增 `ClarifyDimensionSchema`；字符串旧格式自动转 `other` |
| `src/lib/prompts/deconstruct.ts` | 输出规格改对象数组；新增「一条只问一件事」规则与正反例（禁止举例/列选项/括号补充） |
| `src/lib/clarify.ts` | 删除关键词规则表，改 `DIMENSION_OPTIONS` 维度查表；`other` + 是否句给是/否/不确定 |
| `src/lib/pipeline.ts` | `applyAnswers` 维度优先取模型标注值；`applyInferredProfile` 按 `dimension` 过滤 |
| `src/app/page.tsx` | 缺失条件渲染改为取 `.question` |
| `scripts/precompute-cases.ts` | manifest 记账改为按磁盘实际文件数（旧逻辑把 17 个记成 3 个） |
| `docs/` | PLAN §5.4.1、spec §4/§5/§5.1/§7、O28 |

### 验证

| # | 检查项 | 方法 | 结果 |
| --: | :-- | :-- | :-- |
| 1 | 结构化输出 | 真实调用 `deconstruct` | ✅ 4 条，维度分别为 buildTool / versions / other / versions |
| 2 | 复合问题是否拆开 | 看输出 | ✅ 「构建工具及依赖声明方式（…是否用 BOM…）」→ 拆成 buildTool + other 两条 |
| 3 | 维度映射 | 单位断言 6 条 | ✅ 6/6（含 `是`→不写入、`Ubuntu 22.04`→fits、`不确定`→unknown） |
| 4 | 端到端（缓存） | `/api/clarify` + `/api/diagnose` | ✅ 775 ms / 4 条；250 ms / 3 卡全 `fits` |
| 5 | 离线校验 | `precompute-cases.ts --verify` | ✅ **网络调用 0 次，16 ms** |
| 6 | 类型检查 | `tsc --noEmit` | ✅ exit 0 |
| 7 | 生产构建 | `next build` | ✅ exit 0 |

### 耗额度

| 接口 | 本次 | 说明 |
| :-- | --: | :-- |
| 直答 | **约 4 次** | 1 次验证新 prompt + 预计算重建（解构/抽取/基线）+ 1 次校验穿透 |
| 检索 | **约 16 次** | 首次重建时 16 条查询中有 2 条限流失败，第二次重跑补齐 |

> 教训：`multiAngleSearch` 用 `Promise.allSettled` **静默丢弃**失败的检索，
> 首次重建时候选数从 120 掉到 111 却没报错，是离线校验的「3 次网络调用」才暴露出来。

### 决策

1. **选 B 而不是"只加 prompt 约束"**：约束能减少复合问题，但只要维度还靠正则猜，
   下一次措辞变化就会再错一次。根因是"推理链太长"，不是"prompt 不够严"。
2. **维度由模型给、选项由本地查表**：让模型连选项一起生成会多一次调用且不稳定；
   维度是"这句话在问什么"，只有生成它的模型知道；选项是有限枚举，本地表最可靠。
3. **旧格式（纯字符串）仍兼容**：模型偶尔回退成字符串数组，转成 `other` 继续跑，
   比整个解构降级成"单 query + 空画像"划算。
4. **重建缓存时先备份**：`cases/precomputed` 备份到 `.cache/precomputed-backup`，
   因为 `--clean` 会整目录删除，而 Demo 依赖它零网络。

### 遗留

- `multiAngleSearch` 的静默失败要修（预计算时应把失败的 query 打出来并重试）。
- 演示截图需重拍：澄清面板现在有 4 条问题，布局与之前不同。
- `versions` / `hardware` 仍不参与冲突判定（O25 遗留）。

### 下一步

1. 用户在浏览器里跑一遍新流程，确认 4 条问题与选项
2. 重拍演示截图
3. 部署 AiWorks

---

## 2026-11-17 · 会话 11：落地协作约定，修检索静默失败（O29）

**目标**：用户要求改变工作方式——「先做计划再动手，每次改完让独立测试 agent 验证，反复修完再交付」。
同时修掉会话 10 暴露的 `multiAngleSearch` 静默失败。

**结论**：约定已写入 `AGENTS.md`（仓库根目录，任何 agent 动手前应先读）。O29 已修，
单元测试 3/3，离线校验仍为 **0 次网络调用**。

### 新增：协作约定

| 文件 | 内容 |
| :-- | :-- |
| `AGENTS.md` | 工作循环（计划 → 动手 → 独立测试 → 自修 → 交付）、汇报口径、额度纪律、文档职责、已知坑清单 |

### 改动（O29）

| 文件 | 动作 |
| :-- | :-- |
| `src/lib/zhihu/client.ts` | `multiAngleSearch` 新增 `onQueryFailure`；失败重试 1 次（800 ms）；**全部失败时抛错** |
| `src/lib/pipeline.ts` | `search:done` 事件新增 `failedCount`，失败时 `console.warn` |
| `src/app/page.tsx` | 日志追加「（N 条检索失败，结果可能不完整）」 |
| `scripts/precompute-cases.ts` | 打印失败条数；有失败则 exit code 非 0 |

### 验证

| # | 检查项 | 方法 | 结果 |
| --: | :-- | :-- | :-- |
| 1 | 类型检查 | `tsc --noEmit` | ✅ exit 0 |
| 2 | 重试与失败上报 | `.cache/test-retry.ts`（mock fetch） | ✅ 3/3：重试成功 / 持续失败仍保留其他候选 / 全部失败抛错 |
| 3 | 生产构建 | `next build` | ✅ exit 0，`BUILD_ID` 存在 |
| 4 | 离线回归 | `precompute --verify` | ✅ 网络调用 0 次 / 22 ms |
| 5 | 失败退出码（新增分支） | 临时 case + 无效密钥 | ✅ `exit code: 1`，打印「1/1 个 case 预计算失败」 |
| 6 | 独立测试 agent | 两轮复核 | ✅ 第二轮终判**通过**（见下） |

### 测试 agent 结论

独立 agent `verifier` 两轮复核，终判 **通过**。

**第一轮（有条件通过）**发现 4 个问题，其中 1 个中等风险：

| # | 问题 | 严重度 |
| --: | :-- | :-- |
| R1 | 聚合错误串「…多为网络或频率限制」把真实原因吞了，加上 rate 正则含 `检索全部失败`，导致**缺 Secret / 20001 也会被判成"请求太频繁"** | 中（部署前必修） |
| R4 | 预计算里「✓ 离线校验通过」与「✗ case 失败」同屏，自相矛盾 | 低 |
| R5 | 测试脚本固定 query 名，第二次跑会命中 L2、fetch 0 次导致断言假失败 | 测试缺陷 |
| — | 新增的 `entries.length !== cases.length` 分支**从未被执行过** | 证据缺口 |

**第二轮修复**：
- `client.ts` 聚合串改为 `检索全部失败（N 条请求，重试后仍失败）：<底层第一条错误>`，原因透传
- `errors.ts` rate 正则移除 `检索全部失败`
- 修一个 TS 控制流坑：`let firstError: Error | null` 赋值在 forEach 回调里会被窄化成 `null`（`tsc` 报 `never`），改用 `const errors: Error[] = []`
- `precompute-cases.ts` 新增 `pass && !complete` 分支：打 `△` 而不是 `✓`，并 exit 1
- 测试脚本补 2 条断言（合法性空结果、双端点失败）与 1 条 R1 断言，并用唯一 query 后缀做缓存隔离 → **7/7**
- 造临时 case + 无效密钥，强制走「case 整体失败」路径，实测 `exit code: 1`，事后删除临时 case 并恢复 manifest

**第二轮的独立核验证据**：`BUILD_ID` 变化、page chunk 哈希变化、客户端包含 `频率限制` 且不含 `检索全部失败`、服务端包含 `重试后仍失败` —— 证明构建确实跑在修复后的树上。

**遗留（非阻塞，agent 明确标注）**：
- `Code=10001`（参数错）落到 fallback `server`，文案不准（重试不会好）
- 503 返回 HTML 时会被判成 `structure`（"模型没按格式返回"），实际是接口挂了
- 正常 precompute 的 `✓` / `△` 两行仍只有代码审查、没有执行证据（风险极低）

> 环境限制：测试 agent 的 shell 在本工作区被 ACL 拦住（`SetNamedSecurityInfoW` Win32 5），
> 它改为「文件系统证据 + 静态审查」，命令由 lead 执行。这一点已记入 `AGENTS.md` §1.3。

### 耗额度

| 接口 | 本次 | 说明 |
| :-- | --: | :-- |
| 直答 | **0 次** | 全部用 mock fetch 与缓存 |
| 检索 | **0 次** | 同上 |

### 决策

1. **失败重试只做 1 次、不做无限重试。** 限流（30001）打得更狠没有意义；
   重试一次覆盖偶发 503 已经够，剩下的靠 `failedCount` 如实上报。
2. **全部失败必须抛错，不能返回空数组。** 返回空数组会让上层走到"没有解法"的文案，
   把一次故障说成"这个问题确实没人写过"——这正是本项目最反对的那类误导。
3. **预计算把失败当致命错误。** 零网络是预计算的唯一存在理由，
   有洞就必须当场 exit 非 0，而不是等现场演示时才穿透。

### 遗留

- 重试间隔固定 800 ms，未做指数退避（直答那边有退避，检索没有）。
- 测试脚本已从 `.cache` 迁到 `scripts/tests/multi-angle-search.test.ts`（进入 tsc 覆盖范围，
  自带测试用假密钥，无需 `--env-file`），并在 `package.json` 加了 `npm run test:search`；
  但整体测试体系仍是零散脚本（O16 单测仍待做）。

### 下一步

1. 用户浏览器复核新的澄清面板（4 条问题）
2. 重拍演示截图
3. 部署 AiWorks（注意：`cases/precomputed/*.json` 不在 Git 里，需单独上传）

---

## 2026-11-17 · 会话 12：直答网关返回 HTML 的排查与修复（O30）

**目标**：用户带澄清回答跑问诊时，界面报 `直答返回非 JSON: <!doctype html>…`，先定位是什么，再修。

**结论**：不是 prompt 太大、不是签名、不是数据问题。**是平台网关偶发返回的 HTML 拦截页**，
而旧代码丢了状态码、还不重试。已修，新增 3 条回归断言全部通过。

### 排查路径（每步都有实测）

| 步骤 | 动作 | 结果 |
| --: | :-- | :-- |
| 1 | 最小 prompt 直连 `v1/chat/completions`（当前实现头） | `200 + application/json`，耗时 2.1 s，响应头 `server: BLB` |
| 2 | 同上 + 带浏览器 User-Agent | `200 + application/json`，耗时 2.1 s → **不是缺 UA 被 WAF 拦** |
| 3 | 构造**真实 30.8 KB 抽取 prompt**（18 条证据 + 澄清回答）直连 | `200 + JSON`，耗时 7.6 s，抽取正常 → **不是体积问题** |

→ 唯一解释：用户那次请求撞上了网关的瞬时拦截页。

### 改动

| 文件 | 动作 |
| :-- | :-- |
| `src/lib/zhihu/client.ts` | 先读 body 再解析；非 JSON 按 `5xx/403/429/200-but-HTML` 判定为偶发并短退避重试（1.5→2.7→4.9 s）；重试耗尽后抛错带 **HTTP 状态 + content-type + body 前 120 字**；401/400 不重试 |
| `src/lib/errors.ts` | 新增网关页规则（排在 `structure` 之前），分类为 `server`，文案说明是平台网关而非用户环境 |
| `scripts/tests/zhida-gateway.test.ts` | **新增** 3 条回归断言（mock fetch） |

### 验证

| # | 检查项 | 方法 | 结果 |
| --: | :-- | :-- | :-- |
| 1 | 503+HTML 自动重试 | mock：第 1 次 503 HTML、第 2 次 JSON | ✅ fetch 2 次，拿到内容 |
| 2 | 401+HTML 不重试 | mock：始终 401 HTML | ✅ fetch 1 次，错误串含 `HTTP 401` 与 `text/html` |
| 3 | 分类正确 | `classifyError` | ✅ `server`（不是 `structure`） |
| 4 | 检索测试无回归 | `multi-angle-search.test.ts` | ✅ 7/7 |
| 5 | 类型检查 | `tsc --noEmit` | ✅ exit 0 |
| 6 | 生产构建 | `next build` | ✅ exit 0，`BUILD_ID` 存在 |
| 7 | 独立测试 agent | 两轮复核 | ✅ 第二轮判**通过**，并补出 3 个缺口 |
| 8 | 补强后的网关测试 | `zhida-gateway.test.ts` | ✅ **6/6**（新增 200+HTML / 始终 503 恰好 4 次 / ECONNRESET 重试） |

### 耗额度

| 接口 | 本次 | 说明 |
| :-- | --: | :-- |
| 直答 | **3 次** | 2 次最小探测 + 1 次真实 prompt 复现 |
| 检索 | **0 次** | 复现脚本全程命中缓存 |

### 决策

1. **先复现、再改代码。** 如果直接"加个重试"了事，就会把一个尚未定性的事故掩盖掉；
   三次探测把范围从"可能是体积/签名/数据"收敛到"网关偶发"，才敢下手。
2. **非 JSON 也要带状态码。** 旧错误串只截 body，等于把最有诊断价值的信息（HTTP 状态）丢了。
3. **网关页短退避、429 长退避。** 两者恢复时间不同：网关页往往一两秒就好，
   限流要等窗口（7 s 起）。用同一套退避会浪费时间或无效重试。
4. **401/400 不重试。** 凭证或参数问题重试一千次也一样，只会拖慢报错。

### 遗留

- 真实网关抖动无法在本地复现，重试是否够用只能靠线上观察。
- `429 + HTML` 统一走 429 长退避（与 `429 + JSON` 一致），极端情况下多等几秒。
- 错误串只保留 body 前 120 字，深度排障需临时加日志。
- `zhida` 超时 90s；一次真挂满 + 4 次重试的理论最坏等待较长（实际很少触发）。

### 测试 agent 结论（第二轮）

**通过**，无必须上线前修的项。它同时指出三个我没覆盖到的缺口，已全部补上：

| # | 它指出的问题 | 我的处理 |
| --: | :-- | :-- |
| 1 | `200 + HTML`（正是事故原型）零覆盖——删掉那行，原 3 条断言仍全绿 | 新增断言：200+HTML 后必须重试并成功 |
| 2 | 网络层异常（超时/重置）完全不重试，而直答并发是 1，一次挂死会堵住后续全部调用 | `fetch` 包 try/catch 走短退避重试；加 `AbortSignal.timeout(90s)` |
| 3 | 新增测试没注册进 `package.json` | 加 `npm run test:zhida`；并把节流/退避做成可覆盖的环境变量，测试 1 秒内跑完 |

它还确认了两个正面结论：**失败不会被缓存毒化**（`cached()` 只在成功后落盘，用户点重试会真的重打请求）；
**错误串全链路不截断**（route → page 的 `rawError` 会把状态码、content-type、body 前 120 字原样给用户看）。

### 下一步

1. 用户重跑刚才失败的那次问诊，确认恢复正常
2. 重拍演示截图
3. 部署 AiWorks（`cases/precomputed/*.json` 需单独上传）

---

## 2026-11-17 · 会话 13：一期登录 + 本机历史（O31）

**目标**：用户希望用知乎账号登录、每人问答记录可保存、可回看。

**结论**：登录骨架补全（缺凭据，未端到端验证）；历史用 `localStorage` 落地，
**不引入服务端存储**，因此不违反 AIWorks「无数据库写入」的部署前提。新增单测 8/8 全过。

### 关键判断

需求 ②（记录保存）与 PLAN §2.6 直接冲突：AIWorks 的适用条件就是"无数据库写入"。
换平台（CloudBase / 云主机）约 2-3 天，还要重登记 OAuth 回调、重新验证零网络缓存。
所以一期走浏览器存储，文案如实写「本机」，**不出现"云端同步"**。

### 改动

| 文件 | 动作 |
| :-- | :-- |
| `src/lib/history.ts` | **新增**。zod 校验、上限 100 条、坏数据单条丢弃、写满砍半重试、按 uid 归属 |
| `src/lib/zhihu/identity.ts` | **新增**。`openapi.zhihu.com/user` + uid 无损解析 |
| `src/app/api/me/route.ts` | **新增**。登录态；未登录/过期均 200 |
| `src/app/api/auth/logout/route.ts` | **新增**。退出只清 cookie，不动本机记录 |
| `src/app/api/auth/callback/route.ts` | 补 state 校验；成功后清一次性的 state cookie |
| `src/app/history/page.tsx` | **新增**。列表 / 展开详情 / 删除 / 清空 |
| `src/app/page.tsx` | 问诊成功后写入历史；顶栏加「问诊历史」 |
| `scripts/tests/history.test.ts` | **新增** 8 条断言 |
| `docs/plans/2026-11-17-history-and-login.md` | **新增** 实施计划 |

### 验证

| # | 检查项 | 方法 | 结果 |
| --: | :-- | :-- | :-- |
| 1 | 历史存取 | `history.test.ts` | ✅ 8/8（读回 / 淘汰 / 坏数据 / 砍半 / quota / uid 过滤 / 删除清空 / uid 无损） |
| 2 | uid 无损 | 同上 | ✅ `2^53+1` 经 `JSON.parse` 变成 `9007199254740992`，正则提取保持原值 |
| 3 | 类型 | `tsc --noEmit` | ✅ exit 0 |
| 4 | 构建 | `next build` | ✅ exit 0；`/history` 5.37 kB |
| 5 | 路由 | `/`、`/history`、`/api/me` | ✅ 均 200；`/api/me` → `{"authenticated":false,"oauthAvailable":false}` |

### 耗额度

| 接口 | 本次 | 说明 |
| :-- | --: | :-- |
| 直答 | **0 次** | 历史是读本地，不重算 |
| 检索 | **0 次** | 同上 |

### 决策

1. **不为了"云端存"换部署平台。** 换平台的隐性成本（域名、OAuth 回调重登记、缓存重验）
   远高于功能本身，而演示只需要"能看到自己的历史"。
2. **记录按 uid 归属，哪怕现在没有服务端。** 二期换存储时数据结构不用改。
3. **未登录也能用。** 历史记录 `ownerUid = null`，页面标「匿名」；
   登录后默认只看自己的，切换账号不会看到别人的。
4. **写满时砍半而不是直接报错。** 保留最近的记录比"一条都存不进去"有用；
   仍然失败才提示"存储空间不足"。
5. **state 校验按"平台回传才校验"处理。** 官方文档记录过不回传的偏差，
   强校验会让登录整体不可用——那不是安全，是坏掉；所以降级为日志告警。

### 遗留

- **登录未端到端验证**：缺 `ZHIHU_OAUTH_APP_ID` / `APP_KEY`，只验证了"未配置时优雅降级"。
- **token 只有 1 小时且无 refresh**：用户每小时需重新登录，需要更友好的过期提示（已有文案，未真人验证）。
- localStorage 约 5 MB、换设备即丢（方案固有限制，已在页面如实说明）。
- 历史页的浏览器交互（展开、删除、清空确认框）只做了代码层检查，未真人验证。

### 下一步

1. 用户在浏览器走一遍：问诊 → 看历史 → 展开详情 → 删除
2. 申请 OAuth 凭据后联调登录
3. 重拍截图 / 部署 AiWorks

### 补充：两轮测试 agent 复核（同一会话）

两轮都判**不通过**，共抓出 6 条必修。全部已修，并补了能守住它们的测试。

| 轮次 | 问题 | 修法 |
| --: | :-- | :-- |
| 1 | `Response.redirect()` 的 headers 是 immutable，追加 `Set-Cookie` 必抛错 → **登录三路由全 500** | 实测确认 `THROWS: immutable`；新增 `redirectWithCookies()` 手工构造 302 |
| 1 | `?oauth=ok/failed` 无生产方/消费方，登录反馈静默 | callback 带上参数，history 页消费并展示 |
| 1 | `ownerUid` 在「跑完才取」→ 已登录可能存成匿名 | 改为开跑前 `ensureMe()` |
| 1 | `state` 校验可被「无 cookie」绕过 | 改为 fail-closed，并抽出纯函数 `decideOAuthState` |
| 2 | **`state` 从没发给授权端点** → 校验永不执行 | `authorizeUrl(uri, state)` 写入 URL + cookie |
| 2 | 成功回调没带 `?oauth=ok` → 绿色横幅是死代码 | 补参数，且用 `/api/me` 结果把关（防伪造） |

顺手加固：读失败时拒绝整表覆盖写；`deleteRecord` 返回布尔；`extractUid` 多次出现即 fail-closed；
证据 URL 限 http(s)；`/api/me` 去掉二次 decode；`Max-Age` 取整；退出登录同时清 state cookie。

**新增测试** `scripts/tests/auth-state.test.ts`（3/3）：state 四分支判定、302 多 Set-Cookie、
`authorizeUrl` 必须带 state。四套测试合计 **27/27**（history 11 + search 7 + zhida 6 + auth 3）。

---

## 会话 14 · 私有仓库 + CloudBase 云托管通道

### 起因

用户追问两件事：把仓库推到私有 GitHub；官方推荐的 CloudBase 一站式部署怎么操作。

### 决策：CloudBase 三条路只有一条能用

| 方式 | 判定 | 理由 |
| :-- | :-- | :-- |
| 静态网站托管 | 否 | 必须 `output:'export'`，`/api/*` 消失，且 `ZHIHU_ACCESS_SECRET` 会被打进浏览器包 |
| 云函数 SCF | 否 | 每路由拆一个函数，4 条 SSE 流 + 共享 pipeline 会散架 |
| 云托管（容器） | 是 | 官方迁移指南写明「支持长连接（SSE/WebSocket）、无超时限制」 |

问诊端到端 60~120 秒，超时限制直接决定方案能不能用。

### 改动

| 文件 | 改什么 |
| :-- | :-- |
| `.gitignore` | 放行 `cases/precomputed/*.json`（20 缓存 + manifest，约 555 KB）→ 服务器 `git clone` 就能离线演示 |
| `next.config.mjs` | 加 `output: 'standalone'`（`next start` 仍可用，两条部署路径共用一份配置） |
| `Dockerfile` | 三段构建：deps → builder → runner，非 root 用户，显式 `COPY cases` |
| `.dockerignore` | 排除 `.env.local` / `node_modules` / `.next` → **密钥不进镜像层** |
| `deploy/cloudbase.md` | 云托管五步 + 与云主机对照表 + 6 条坑 |
| `deploy/README.md` | §3 补 `git clone` 路径 |
| `AGENTS.md` | 缓存已入库；standalone 产物追踪跟不到运行时 fs 读取 |

### 关键发现：standalone 的 `cases` 到底带不带

预判是"产物追踪只跟 `import`，运行时 `fs` 读到的 `cases/precomputed` 不会进镜像"，所以 Dockerfile 写了显式
`COPY cases`。**实测 `.next/standalone/cases/precomputed` 里 21 个文件都在**——但这属于实现细节，
不能当契约。显式 COPY 保留（幂等，且不依赖 Next 版本行为）。

### 验证证据

| 检查 | 命令 | 结果 |
| :-- | :-- | :-- |
| 类型 | `tsc --noEmit` | exit 0 |
| 构建 | `next build` | exit 0，12 页，产出 `.next/standalone/server.js`（88.9 MB） |
| 四套测试 | `tsx scripts/tests/*.test.ts` | **27/27** |
| 镜像布局 | 照 Dockerfile 拷 standalone + static + cases 到临时目录，`node server.js` 起服务 | `/` 200（6.5 KB，含「问诊」「看山」「.css」）、`/history` 200、`/api/me` 200 `{"authenticated":false,"oauthAvailable":false}` |
| **L3 在镜像布局里命中** | 同一进程 POST `/api/diagnose`，secret 故意设为无效值 | **108 ms，12 个 SSE 事件，3 张卡 / 120 候选，无 error** |

最后一条是这轮最关键的证据：故意用无效 secret，一旦缓存未命中就会立刻鉴权失败而不是偷偷花掉
2 次直答 + 14 条检索。108 ms + 出卡 = 命中，且证明 `process.cwd()` 指向的 `cases/` 在容器布局里是对的。

### 额度

直答 **0** 次、检索 **0** 条（全部离线验证）。

### 下一步

1. 推到私有 GitHub 仓库（凭据在本机 Credential Manager，用户需先建空仓库）
2. 部署路径二选一：云主机（已备脚本）或云托管（已备 Dockerfile）
3. OAuth 凭据到手后补登录联调

### 补充：推送私有仓库 + 一个真坑

**仓库**：<https://github.com/shirasawa11/kanshan-wenzhen>（私有）。
未授权访问 `api.github.com/repos/...` 返回 **404**，说明私有生效；`ls-remote` 的 `main` 与本地 HEAD 一致。

**推送前的密钥扫描**（先查再推，不是推完再查）：

| 检查 | 命令 | 结果 |
| :-- | :-- | :-- |
| 密钥是否进过历史 | `git log --all -S'22dec277…'` | 0 命中 |
| `.env.local` 是否被跟踪 | `git log --all -- .env.local` | 从未跟踪 |
| 工作区被跟踪文件里是否有密钥 | `git grep -l '22dec277'` | 无 |

**坑：本机 git 全局配了 `socks5://127.0.0.1:7897`，走代理推 GitHub 会失败。**

```
fatal: unable to access 'https://github.com/...': TLS connect error:
error:0A000126:SSL routines::unexpected eof while reading
```

排查顺序（先分清是"网络不通"还是"代理配错"）：

1. `curl https://github.com` → **200，1.9s** ⇒ 直连没问题，不是网络挂了
2. `netsh winhttp show proxy` → Direct；环境变量无 proxy
3. `git config --global --get http.proxy` → `socks5://127.0.0.1:7897`，端口确实在听 ⇒ **代理在跑但过不了 TLS**
4. `git -c http.proxy= -c https.proxy= push` → 成功

处理：只对**本仓库**设 `http.proxy=""` / `https.proxy=""`，不动全局配置
（全局那行可能是用户其它仓库在用，改了会连累别人）。以后这个报错再出现，先想这条。

**决策**：用户选定**云托管**（默认域名免备案、SSE 原生支持）。云主机的
`bootstrap.sh` / `kanshan.service` / `nginx.conf.example` 保留，作为演示前的 Plan B。

---

## 会话 15 · 提交物核对，部署路线回摆到 AI Works

### 触发

用户问「提交物只需要一个 demo 链接就行对吗」，并在看到 CloudBase 报价后提出改回 AiWorks（参赛渠道、免费），
前提是「能保存用户历史就行」。

### 纠正：提交物不止一个链接

| | 材料 | 状态 |
| :-- | :-- | :-- |
| 必交 | ① 公网可访问、可操作的 Demo 链接 | 未部署 |
| 必交 | ② 产品说明计划书 | **还没写** |
| 选交加分 | ③ 开源仓库链接 | 已推私有仓库，公开性待确认（PLAN §2.5） |
| 选交加分 | ④ 线上公开演示视频 | 未录 |

`HANDOVER.md` 记着官方的硬话：「没有可访问链接直接失去参赛资格」。所以部署躲不掉。

### 成本事实（上一轮我漏说的）

CloudBase 是**两层计费**：① 环境套餐（个人版 ¥19.9/月）② 云托管实例按 CPU/内存 × 时长扣资源点。
我此前只提了 ②，没提 ①，导致用户直接在付款页上被劝退——这是汇报口径上的疏漏。

补全后的事实：免费体验版 ¥0/月、3,000 资源点、每账号限 1 个、单次可续 6 个月；
1,000 资源点 ≈ ¥1，而常驻实例一天就能把月额度烧穿 ⇒ 免费版必须 `--min-num 0`（冷启动 5–15s）。
**且官方定价页 FREE 档列的是「数据库、函数、存储与 CDN」，没列云托管** ⇒ 免费版能否开云托管只能试。

### 决策

- 部署改走**知乎 AI Works**（参赛渠道、免费）
- CloudBase 环境**未创建，零成本**，暂停；`Dockerfile` 与云主机脚本留作 Plan B，不删
- 「保存用户历史」= 同一浏览器能翻看 ⇒ 现有 `localStorage` 实现**已满足，不改代码**（`history.test.ts` 11/11）

### AI Works 资料核查（只查到二手，缺关键细节）

- `zhihu.com/ai-works` → **404**，没找到对外文档页
- 二手报道口径一致：实名认证 → 上传完整项目 `.zip` → 云端工程检测 / 依赖安装 / 构建 / 部署 → 给链接；
  失败给错误码 + 日志摘要（可复制）；上线前过安全检测 + 内容审核
- 第三方 skill 提到「`frontend.deploy.json` 缺失 / 部署包校验失败 / 错误码 8」——**未经官方确认**，仅登记为风险
- 仍未确认：**SSE 支持**、**请求超时上限**、**环境变量怎么配**、**部署包结构要求**

### 风险重估（这轮最重要的判断）

L3 预计算把演示 case 的端到端压到约 100ms（会话 14 实测 108 ms / 3 卡 / 120 候选），
所以「平台不支持 SSE」「平台超时 30s」这两个最吓人的未知项，**杀伤力大幅下降**：
命中缓存时本来就是瞬时返回，流不流式根本看不出来。
真正剩下的风险只有一条：**评委自己输入新问题** → 走真实调用 → 慢，可能撞超时。

### 新增

| 文件 | 作用 |
| :-- | :-- |
| `deploy/make-package.ps1` | 白名单打包 + 自检（体积 / 文件数 / 根有 package.json / 21 个预计算 / 泄漏扫描） |
| `.gitignore` | 排除 `kanshan-aiworks.zip`（上传产物不入库） |

踩到一个新坑：**`.ps1` 必须存 UTF8 BOM**。无 BOM 时 Windows PowerShell 5.1 按 GBK 读文件，
中文注释变成乱码后引发解析错误（实测报 `Unexpected token`）。`make-package.ps1` 与 `upload.ps1` 都已转 BOM。

### 验证证据

| 检查 | 结果 |
| :-- | :-- |
| 打包自检 | 0.36 MB / 72 文件 / 根有 `package.json` / 21 个预计算 / 无 node_modules·.env·.git |
| **从零构建**（平台流程复现） | 解压 → `npm ci` 110 包 / 39s → `npm run build` **exit 0**，11 条路由 |

第二条是关键证据：证明这个包能被平台独立构建，而不是「本地有 node_modules 才跑得起来」。

### 额度

直答 **0** 次、检索 **0** 条。

### 下一步

1. 用户上传 zip 试一次，把错误码 / 日志摘要贴回来——这是最权威的答案，比查文档快
2. 从发布页确认四件事：SSE、超时、环境变量、部署包结构
3. **产品说明计划书（必交项）尚未开工**，这是当前最大的未完成项
