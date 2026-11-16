# 看山问诊

> 知乎上的答案不缺，缺的是——**这个答案对我还成立吗**

面向「软件操作 / 大语言模型 / Agent 架构」的技术排障助手。
不输出"最佳方案"，只输出**带前提条件与适用范围**的分支解法。

知乎黑客松 S3 · 湾区共创季 ｜ AI × 知识与探索赛道

---

> **接手本项目？先读 [`docs/HANDOVER.md`](docs/HANDOVER.md)** ——
> 当前进度、下一步、以及四条「动手前必读」的禁区（含直答额度仅 100 次的硬约束）。

## 快速开始

```bash
npm install
npm run check-env     # 环境自检，会实际调用接口验证
npm run dev           # http://localhost:3000
```

**唯一必需的环境变量**是 `ZHIHU_ACCESS_SECRET`（[获取地址](https://developer.zhihu.com/profile)）。
它同时提供检索与 LLM 两类能力，**本项目不依赖任何外部 LLM**。

---

## 命令

| 命令 | 作用 |
| :-- | :-- |
| `npm run dev` | 开发服务器 |
| `npm run build` | 生产构建 |
| `npm run typecheck` | 类型检查 |
| `npm run check-env` | 环境自检，实际调用知乎与直答接口 |
| `npm run eval` | 跑全部 case 的完整管线 |
| `npm run eval -- case-001` | 只跑指定 case |
| `npm run eval -- --dry` | 只测检索与重排，不调直答（省配额） |
| `npm run precompute` | **Demo 预计算落盘**，现场零网络调用 |
| `npm run precompute -- --verify` | 离线校验，确认网络调用为 0 |
| `npm run probe:zhida` | 直答结构化输出能力验证 |
| `npm run probe:rate` | 直答限流阈值探测 |

---

## 架构

```
用户输入
   ↓
① 问题解构 + 查询分解      ← 直答调用 1
   ↓  （6-8 条不同角度的检索词）
② 多角度并行检索           ← zhihu_search + global_search，可并发 3
   ↓  （合并去重，实测 8 条 query → 70+ 条候选）
③ 多信号重排 → 截断 Top18  ← 纯本地计算
   ↓
④ 前提抽取 + 卡片合成      ← 直答调用 2
   ↓
⑤ 适用性判定 + 失效预警    ← 纯本地计算
   ↓
SolutionCard[]  （流式推送到前端）
```

### 为什么是这个结构

**多角度检索不是优化，是必需。** `zhihu_search` 单次最多 10 条且不支持翻页，扩大覆盖的唯一途径就是把一个问题拆成多个角度并行检索。而这恰好就是产品的价值主张——用户不知道该搜什么，所以搜不到那条小众帖。

**LLM 调用必须压到 2 次。** 直答实测约每窗口 3 次调用，第 4 次即 429。原设计的 4 处调用必须合并。

---

## 核心数据结构

`lib/schema/solution-card.ts` 中的 `SolutionCard`。三个字段决定了这个项目的价值，**实现时不要简化掉**：

| 字段 | 作用 |
| :-- | :-- |
| `premise.stated` | 区分「原文明说」与「我们推断」。原文没说就老实标 `false`，严禁编造 |
| `applicability` | `fits` / `conflicts` / `unknown` 三态。**冲突的卡片也要展示**并说明原因 |
| `evidence[].fromComment` | 评论是一等证据，实测返回率 88% |

### 为什么评论这么重要

实测发现评论承担三种不可替代的角色：

1. **更快的解法** —— 正文作者踩了两天，评论一行命令定位
2. **时代修正** —— 正文组件已废弃，评论指出替代方案
3. **边界揭示** —— 正文作者只写自己走通的路径，失败者的留言才标出了适用边界

第三种最微妙：没人会在教程里写「本方案仅限 NVIDIA 显卡」，但 Intel 用户的失败留言会告诉你。

---

## 目录结构

```
├── src/                        源码
│   ├── app/                    Next.js App Router
│   │   ├── page.tsx            主界面（流式）
│   │   └── api/diagnose/       问诊接口，SSE
│   ├── components/
│   │   └── SolutionCardView.tsx    解法卡，含三态与评论标识
│   └── lib/
│       ├── pipeline.ts         主管线
│       ├── scoring.ts          多信号重排（赞数权重故意最低）
│       ├── cache.ts            三层缓存 L1内存/L2文件/L3预计算
│       ├── zhihu/client.ts     接口封装，含直答串行节流
│       ├── prompts/            所有 prompt 集中管理
│       └── schema/             zod 数据契约
│
├── cases/                      10 个真实 case + index.json 索引
├── fixtures/zhihu-search/      检索快照，离线开发素材
├── docs/PLAN.md                项目计划书（唯一事实源）
│
├── scripts/
│   ├── check-env.mjs           环境自检
│   ├── eval.ts                 离线评测
│   └── probes/                 一次性能力探测脚本
│
└── 配置文件（Next.js 约定，必须在根目录）
    package.json / tsconfig.json / next.config.mjs
    postcss.config.mjs / tailwind.config.ts
```

路径别名 `@/*` 指向 `src/*`。

> **注意**：根目录曾有一套重构前的遗留副本（`app/`、`components/`、`lib/`、
> `看山问诊-项目计划书.md`），已于 2026-11-16 全部删除。
> 此前 Next.js 会优先使用根目录的 `app/`，导致改 `src/` 不生效——该问题已根治，
> 现在构建入口就是 `src/app/`。**不要再在根目录创建 `app/`。**

---

## 已验证的关键事实

| 结论 | 数据 |
| :-- | :-- |
| 直答可承担结构化抽取 | 嵌套 JSON 合法，对未声明字段返回 `null` 而非编造 |
| 直答限流 | 约每窗口 3 次，10s 间隔仍在第 4 次触发 |
| 检索接口限流独立 | 连续 9 次未触发，可并发 |
| 评论返回率 | 88%（15/17 有评论的条目） |
| 权威等级与赞数独立 | 主 case 为 0 赞 / 权威 4 |
| 重排有效性 | 目标文章从用户视角的第 4 位 → 重排后第 1 位 |
| 全量评测 | 10 个 case 目标证据 10/10 命中 |
| Demo 预计算 | 零网络调用，4–9ms 响应 |
| 画像抗噪 | 30 条收藏中技术类仅 8 条，仍正确推出 agent-arch |

详见 `docs/PLAN.md` §3.6 与 §10.8。

---

## 开发须知

- **接手先读 `docs/HANDOVER.md`**：进度、禁区、遗留问题
- **完整背景读 `docs/PLAN.md`**：唯一事实源，含所有决策依据与实测数据
- 改 `SolutionCard` 结构必须同步更新 `docs/PLAN.md` §4.1
- prompt 改动都在 `src/lib/prompts/`，改动理由与前后效果对比记录到 `docs/DEVLOG.md`
- Access Secret 绝不进前端代码、日志、仓库
