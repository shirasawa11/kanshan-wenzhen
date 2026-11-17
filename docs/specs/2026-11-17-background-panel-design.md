# 技术背景面板（BackgroundPanel）设计

> 状态：设计已确认（2026-11-17），待实现
> 关联：`docs/OPTIMIZATION.md` O26 · `docs/PLAN.md §5.4` 技术画像 · `docs/DEVLOG.md` 会话 6 续

## 1. 问题

`buildDeconstructPrompt` 的环境提取规则是「只提取用户明确说出的信息，严禁推断」（`src/lib/prompts/deconstruct.ts:33-35`）。这条规则本身正确，但它把成本转移给了用户：**用户不知道要写环境，于是判不了。**

实测（2026-11-17，真实接口）：

| 输入 | 抽到的 platform | 判定结果 |
| :-- | :-- | :-- |
| Docker/Ollama 问题，未提系统 | `null` | 4 张卡全 `unknown`，理由统一是「此方案限定 Linux，但你未说明所用平台」 |
| 同上 + 「系统是 Ubuntu 22.04」 | `Ubuntu 22.04` | 4 张卡全 `fits` |

用户在产品里看不到"该写什么"，只能跑完一次问诊、看到「还需要确认」，才知道自己漏了信息——而他已经在这一次问诊上花了 2 次直答和 18 秒。

## 2. 设计决策

| # | 决策 | 理由 |
| --: | :-- | :-- |
| D1 | 前置可跳过 + 后置补充入口，**共用同一面板** | 前置让第一次问诊就准（演示价值）；后置让不愿填写的人也能先看到结果 |
| D2 | 选项用**固定清单 + 其他**，不由模型动态生成 | 少一次直答；选项可预测；不会出现模型抽风生成的奇葩选项 |
| D3 | `background` 与 `inferred` **分开传** | 一个是用户声明，一个是系统推断。混传会让 `premise.stated` 那套诚实原则失效 |
| D4 | 合并优先级：**chips > 描述文本 > 知乎画像** | 点选比随口的描述更接近真实意图；画像永远是最后兜底 |
| D5 | 面板**默认展开**；重跑按钮文案「再问一次，带上背景」 | 展开更显眼、演示更好讲；文案像人话 |

## 3. 交互

```
┌ 问题描述框 ────────────────────────────────┐
│                                            │
└────────────────────────────────────────────┘

技术背景（可选，填了判定会准很多）
  平台    [Windows] [macOS] [Linux] [其他__]
  运行时  [本地] [Docker] [云服务器] [其他__]
  工具链  [Maven] [Gradle] [npm] [pip] [其他__]
  版本/技术栈  [____________________]

[开始问诊]  [填入示例]            □ 与知乎直答对照
```

- 默认展开；不填任何项也能问诊，「可选」即跳过机制，不设「跳过」按钮。
- 单选 chips，每组只能选一个；点「其他」出现自由输入框并自动聚焦。
- 选择写入 `localStorage`（键 `kanshan:background:v1`），刷新不丢。
- 结果页「还需要确认」框内增加按钮「**再问一次，带上背景**」：点击后回到同一面板（已选值保留），改完再点一次即重跑，输入框内容不变。

## 4. 数据契约

```ts
// src/lib/schema/user-profile.ts（新增导出）
export const BackgroundSchema = z.object({
  platform: z.string().nullable().default(null),
  runtime: z.string().nullable().default(null),
  buildTool: z.string().nullable().default(null),
  versions: z.array(z.string()).default([]),
});
export type Background = z.infer<typeof BackgroundSchema>;

// POST /api/diagnose
{ input: string; inferred?: { platform: string|null; domain: Domain|null }; background?: Background }
```

前端只传**有值**的键；未选中的一律不传，避免把"没选"写成"声明了 null"。

## 5. 合并逻辑

改 `src/lib/pipeline.ts` 的 `diagnose()`，把现有的单层 `inferred` 合并扩成两层：

```
platform  = background.platform  ?? rawProfile.environment.platform  ?? inferred.platform  ?? null
runtime   = background.runtime   ?? rawProfile.environment.runtime   ?? null
buildTool = background.buildTool ?? rawProfile.environment.buildTool ?? null
versions  = background.versions.length ? background.versions : rawProfile.environment.versions
```

`missingCritical` 过滤（现有逻辑在 `pipeline.ts:306-309` 只处理了 platform）扩成维度表：

| 已声明维度 | 移除的提示（正则） |
| :-- | :-- |
| platform | `/平台|操作系统|系统/` |
| runtime | `/运行时|容器|Docker|部署方式/` |
| buildTool | `/构建工具|包管理|Maven|Gradle|npm|pip/` |
| versions | `/版本/` |

## 6. 成本与缓存（关键收益）

| 步骤 | 缓存键 | 改背景后 |
| :-- | :-- | :-- |
| 解构 `deconstruct` | `{prompt}`，prompt 只含用户输入 | ✅ 命中 |
| 检索 `search*` | `{query, count, filter}`，query 由解构产出 | ✅ 命中 |
| 重排 `rankCandidates` | 本地计算 | 重算（profile 变了，排序可能微调） |
| 抽取 `extract` | `{profile, evidenceInput}` | ❌ miss → **1 次直答** |

结论：**「先问、再补、再跑」的额度代价是 1 次直答（约 9–16 秒），不是 2 次。** 这让"先看到结果再补背景"这条路线的成本可以接受。

## 7. 边界处理

| 情况 | 处理 |
| :-- | :-- |
| 「其他」填 `Ubuntu 22.04` | 走上一轮新增的平台族匹配，等价于 `Linux` |
| chips 与描述文本冲突 | chips 优先；卡片的 `conflictReason` 写清依据的是哪一层 |
| 只填平台，不填版本 | 允许问诊；版本相关提示仍留在「还需要确认」 |
| 什么都不填 | 行为与改动前完全一致（回归基线） |
| `background` 结构非法 | `safeParse` 失败即忽略并按无背景处理，不返回 4xx（宁可降级，不可阻断） |

## 8. 改动面

| 文件 | 动作 |
| :-- | :-- |
| `src/components/BackgroundPanel.tsx` | 新增：chips + 其他 + localStorage（约 120 行） |
| `src/app/page.tsx` | 接入面板、透传 `background`、结果页加「再问一次，带上背景」 |
| `src/app/api/diagnose/route.ts` | 接收并校验 `background`；顺带修掉 `inferred as any`（O19） |
| `src/lib/pipeline.ts` | 合并优先级 + `missingCritical` 维度过滤 |
| `src/lib/schema/user-profile.ts` | 导出 `BackgroundSchema` |
| `docs/PLAN.md §5.4` | 补「声明式背景」的说明 |
| `docs/OPTIMIZATION.md` | 新增 O26 |
| `docs/DEVLOG.md` | 一条会话记录 |

## 9. 明确不做

- **不做**模型动态生成选项（多一次直答，选项质量不可控）
- **不做**多轮追问（「是训练还是推理」这类追问会把一次问诊拖成三次直答，撞 429）
- **不做**必填校验（背景必须可选，否则违背「降低提问门槛」的产品前提）

## 10. 验收标准

| # | 检查 | 判据 |
| --: | :-- | :-- |
| 1 | 不填背景问诊 | 与改动前一致（示例问题仍约 128 ms 出 4 卡） |
| 2 | 只选平台=Linux 问 Docker/Ollama 问题 | 不再 4 张全 `unknown` |
| 3 | 改背景重跑 | 直答 +1，检索 +0 |
| 4 | `background` 传非法结构 | 不报 4xx，正常问诊 |
| 5 | 类型与构建 | `tsc --noEmit` exit 0；`next build` exit 0 |

## 11. 风险

- **首屏布局变化**：面板默认展开会把「开始问诊」按钮下移，已有的三张演示截图需重拍。
- **chips 覆盖文本**：用户手写"Windows 11"又点选"Linux"时以 chips 为准，可能覆盖真实意图。缓解：`conflictReason` 中显式写出判定所依据的平台值，让用户能自己发现填错。
