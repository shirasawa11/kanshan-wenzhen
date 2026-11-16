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
