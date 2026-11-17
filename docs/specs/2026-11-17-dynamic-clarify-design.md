# 动态澄清面板（ClarifyPanel）设计

> 状态：已实现（2026-11-17，会话 8）
> 关联：`docs/OPTIMIZATION.md` O26 · `docs/PLAN.md §5.4.1` · `docs/DEVLOG.md` 会话 7 / 会话 8
> 前身：本文件初版描述的是「固定 chips 面板（平台/运行时/工具链）」，已按用户反馈推翻重做，现版为动态澄清

## 1. 问题

`buildDeconstructPrompt` 的环境提取规则是「只提取用户明确说出的信息，严禁推断」（`src/lib/prompts/deconstruct.ts:33-35`）。这条规则本身正确，但它把成本转移给了用户：**用户不知道要写环境，于是判不了。**

实测（2026-11-17，真实接口）：

| 输入 | 抽到的 platform | 判定结果 |
| :-- | :-- | :-- |
| Docker/Ollama 问题，未提系统 | `null` | 4 张卡全 `unknown`，理由统一是「此方案限定 Linux，但你未说明所用平台」 |
| 同上 + 「系统是 Ubuntu 22.04」 | `Ubuntu 22.04` | 4 张卡全 `fits` |

### 1.1 为什么固定选项不够

第一版做的是固定在页面上的三组 chips：平台 / 运行时 / 工具链（Maven、Gradle、npm、pip）。

**它只覆盖了「Java/JS 后端排障」这一类问题。** 换成「为什么模型不触发工具调用」「RAG 召回不准」「Agent 循环停不下来」，工具链选项毫无意义；纯提示词问题连平台都不重要。

用户的原话是：*「你给的技术背景只对于小部分问题是适用的」*。这是对的，所以固定面板被删除。

## 2. 关键发现：动态问题已经免费存在

`deconstruct` 每次都会返回 `missingCritical` ——「缺失且会影响判断的关键条件」，它是模型**针对这一道题**生成的。实测两道题的输出完全不同：

| Docker 显卡透传问题 | LangChain4j 版本冲突问题 |
| :-- | :-- |
| 宿主机操作系统及发行版版本 | 升级前后的具体版本号 |
| 是否已安装 NVIDIA Container Toolkit 及是否注册到 Docker | 构建工具及依赖声明方式 |
| 宿主机 NVIDIA 驱动版本 | 是否同时引入多个 langchain4j 模块 |
| 容器内具体表现：日志无 CUDA 输出还是设备节点缺失 | — |

**所以不需要额外一次 LLM 调用来生成选项。** 要做的是把 `missingCritical` 从「结果页的提示文字」变成「读题后的可回答问题」。

## 3. 设计决策

| # | 决策 | 理由 |
| --: | :-- | :-- |
| D1 | 输入问题**之前**不显示任何环境选项 | 此时根本不知道要问什么，显示什么都是错的 |
| D2 | 问题来自 `missingCritical`（动态），选项来自本地规则（固定） | 少一次直答；选项可预测；不会出现模型抽风的奇葩选项 |
| D3 | **检索在提问之前跑完** | 检索不依赖回答。先跑完进缓存，用户填完只等抽取（9s），而不是检索+抽取（13s） |
| D4 | 每条都能答「不确定」 | 蒙一个假答案会把 `applicability` 从诚实的 `unknown` 变成错误的 `fits` |
| D5 | 全部选填，可整段跳过 | 保持「降低提问门槛」的产品前提；跳过只是判定更保守 |
| D6 | `answers` 与 `inferred` 分开传 | 一个是用户声明，一个是系统推断，混传会让 `premise.stated` 的诚实原则失效 |

## 4. 交互

```
输入问题 → 点「开始问诊」
   ↓ 读题（解构，1 次直答）+ 检索（并发，进缓存）
「读完你的问题，还需要确认这几件事」
   宿主机操作系统及发行版版本
     [Windows] [macOS] [Linux] [不确定]  [或自己填____]
   是否已安装 NVIDIA Container Toolkit…
     [是] [否] [不确定]  [或自己填____]
   宿主机 NVIDIA 驱动版本
     [填一下____]
   [带着这 2 个条件开始检索]  [跳过，直接看结果]
   ↓ 抽取（1 次直答）
卡片
```

- 面板出现在按钮下方，读完题后自动滚入视野。
- 「带着这 N 个条件开始检索」会随已填数量变化；全空时显示「开始检索」。
- 跳过后仍会出卡，只是缺条件的条目留在「还需要确认」里。
- 跑完仍缺条件时，「还需要确认」框提供「补充条件，再检索一次」，回到同一面板（已填内容还在）。

## 5. 选项规则（`src/lib/clarify.ts`）

**维度由模型标注，选项按维度查表。** 不再从问题文本里正则猜字段。

| dimension | 选项 |
| :-- | :-- |
| `platform` | Windows / macOS / Linux |
| `runtime` | 本地 / Docker / 云服务器 |
| `buildTool` | Maven / Gradle / npm / pip |
| `hardware` | NVIDIA / AMD / Intel |
| `versions` | 自由输入 |
| `other` | 自由输入；若问题以「是否/有没有」开头，给 是 / 否 / 不确定 |

所有选项组末尾统一补「不确定」。最多问 5 条，再多就从"问诊"变成"审问"了。

> **⚠️ 两版之间踩过的坑**（2026-11-17）：
> 1. 初版把「是否」规则排在最前，导致「构建工具及依赖声明方式（…**是否**用 BOM…）」
>    只给了「是/否」，用户选「是」后系统把「是」当成构建工具名，判出
>    **「你使用 是，此方案基于 Maven」**。→ 规则重排 + 值域校验（§7.1）。
> 2. 重排只是止血：只要还在"从问题文本猜维度"，中文分隔符的语义过载
>    （「及」既连接同义成分，也连接两个独立问题）就必然继续出错。
>    → 改为让模型直接输出 `dimension`，并在 prompt 里要求**一条只问一件事**。

### 5.1 「一条只问一件事」的 prompt 约定

反例（错）：
```
{"dimension":"other","question":"构建工具及依赖声明方式（Maven/Gradle、是否用 BOM 或统一版本变量）"}
```
正例（对）：
```
{"dimension":"buildTool","question":"构建工具是哪个"}
{"dimension":"other","question":"依赖是否用 BOM 或统一版本变量管理"}
```

实测效果（演示案例，2026-11-17）：原来的复合条目被拆成
`[buildTool] 构建工具是哪个` + `[other] 依赖版本是怎么声明的` 两条独立问题。

## 6. 数据契约

```ts
// src/lib/schema/user-profile.ts —— 模型直接给出缺失条件及其维度
MissingCondition = { dimension: 'platform'|'runtime'|'buildTool'|'hardware'|'versions'|'other',
                     question: string }
// UserProfile.missingCritical: MissingCondition[]   （兼容旧格式：纯字符串会被转成 dimension='other'）

// src/lib/clarify.ts
ClarifyItem  = { dimension; question: string; options: string[] | null }
ClarifyAnswer = { question: string; answer: string }

// POST /api/clarify  → SSE，最后发 { type: 'clarify:done', items, candidateCount, queryCount }
// POST /api/diagnose → SSE，入参 { input, inferred?, answers?: ClarifyAnswer[] }
```

`POST /api/diagnose` 对 `answers` 走 `z.array(ClarifyAnswerSchema).max(8).safeParse`，**非法即降级**而不是 4xx——澄清是可选增强，格式不对不该让人连问题都问不了。

## 7. 回答如何生效

1. **按 `dimension` 直接落到对应字段**（`applyAnswers`）：`platform` / `runtime` / `buildTool` / `hardware` 直接赋值，`versions` 追加进数组。
   维度的来源是模型标注（`missingCritical[].dimension`），**不再用正则从问题文本里猜**。
   只有找不到维度时（旧缓存、字符串条目）才退回关键词匹配。
2. **`other` 维度**（例如「容器内日志没有 CUDA 输出」「依赖版本怎么声明」）不写环境，但原样拼进抽取 prompt 的「用户补充的条件」段落——模型比正则更懂它是什么意思。

「不确定」的处理：算「已经问过」（从 `missingCritical` 中移除，不再追问），但**绝不写进 `environment`**。

优先级：`澄清回答（声明） > 描述文本（声明） > OAuth 画像（推断）`。

### 7.1 写入前的值域校验（`ANSWER_VALUE_PATTERNS`）

回答被映射到某个维度之后，还要过一道「这个值像不像该维度的值」：

| 维度 | 接受的样子 |
| :-- | :-- |
| `platform` | Windows / macOS / Linux / Ubuntu / Debian / WSL… |
| `runtime` | 本地 / Docker / 云 / 服务器 / k8s… |
| `buildTool` | Maven / Gradle / npm / pip / poetry / cargo… |
| `hardware` | NVIDIA / AMD / Intel / RTX / Radeon / Apple… |
| `versions` | 含数字或「版 / beta / rc」 |

不合格的回答**不写进环境，但问题仍算问过**（不再追问）。
这是「你使用 是，此方案基于 Maven」那个 bug 的第二道防线：
选项顺序可能再被改错，用户也可能自己在输入框里打「是」。

另外构建工具的比较从「严格相等」改为「包含」：
`Maven`、`Maven Wrapper`、`Apache Maven` 是同一件事，严格相等会造出假冲突。

## 8. 成本

| 场景 | 直答调用 | 说明 |
| :-- | --: | :-- |
| 读题（`/api/clarify`） | 1 次 | 解构；检索同时跑完并进缓存 |
| 出卡（`/api/diagnose`） | 1 次 | 解构与检索全部命中缓存，只有抽取 |
| **合计** | **2 次** | 与改动前完全一致，跳过澄清也是 2 次 |
| 改回答重跑 | 1 次 | 只有抽取 miss |

## 9. 明确不做

- **不做**模型动态生成选项（多一次直答，选项质量不可控）
- **不做**多轮追问（会把一次问诊拖成三次直答，撞 429）
- **不做**必填校验（背景必须可选）
- **不做**输入前就展示固定 chips（第一版的做法，已删除）

## 10. 验收标准

| # | 检查 | 判据 |
| --: | :-- | :-- |
| 1 | 读题后出现动态问题 | 问题文本来自 `missingCritical`，不同问题问的东西不同 |
| 2 | 选项按类型正确推导 | 是非题→是/否；系统→OS 三选；版本→自由输入 |
| 3 | 带回答出卡 | `platform=Linux` 后，原 4×`unknown` 变 4×`fits` |
| 4 | 跳过后仍出卡 | 卡片正常生成，缺条件留在「还需要确认」 |
| 5 | `answers` 非法 | 不返回 4xx，按无回答降级 |
| 6 | 类型与构建 | `tsc --noEmit` exit 0；`next build` exit 0 |

## 11. 风险

- **多一次停顿**：两段式必然比"一口气出结果"多一个交互点。缓解手段是检索前置（只等抽取）与「跳过」按钮。
- **`missingCritical` 质量依赖模型**：如果模型生成的条目本身是废话，面板就会问废话。当前 prompt 已限制「只列真正影响方案选择的，最多 4 条」。
- **首屏布局变化**：面板不再常驻，但澄清面板出现时仍会把内容下推，`docs/assets/preview-*.jpeg` 需按新流程重拍。
