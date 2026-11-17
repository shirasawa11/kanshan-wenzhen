# 一期：知乎登录 + 本机历史记录

> 状态：已确认（2026-11-17），实施中
> 关联：`docs/OPTIMIZATION.md` O31 · `docs/DEVLOG.md` 会话 13

## 1. 为什么是一期

用户要两件事：① 用知乎账号登录；② 每人问答记录可保存、可回看。

第 ② 条撞上一个硬约束：**AIWorks 部署方案明确「不含数据库写入」**（`PLAN §2.6`），
而选 AIWorks 的理由正是"无数据库写入"。换平台（CloudBase / 云主机）成本约 2-3 天，
还要重登记 OAuth 回调地址、重新验证零网络缓存。

因此一期做**浏览器 localStorage 版历史**：

- 零服务端存储 → 不违反 AIWorks 约束，不动部署
- 打开历史直接渲染已存的卡片，**不重跑问诊、不消耗直答额度**
- 文案如实写「保存在本机浏览器」，不吹"云端同步"

登录仍然做，因为它是**身份**的来源：记录按 `uid` 归属，等二期换成服务端存储时不用改数据结构。

## 2. 范围

### 2.1 做

| # | 内容 | 文件 |
| --: | :-- | :-- |
| 1 | 历史存取层（zod 校验、上限 100 条、版本化 key、按 uid 归属） | `src/lib/history.ts` |
| 2 | 知乎身份接口（`GET https://openapi.zhihu.com/user`，**无损解析 uid**） | `src/lib/zhihu/identity.ts` |
| 3 | 当前登录态接口 | `src/app/api/me/route.ts` |
| 4 | 修 OAuth 回调的 state 校验（现在下发了却从不校验） | `src/app/api/auth/callback/route.ts` |
| 5 | 历史页（列表 + 详情 + 删除 + 清空） | `src/app/history/page.tsx` |
| 6 | 问诊成功后写入历史；顶栏显示登录态与「历史」入口 | `src/app/page.tsx` |

### 2.2 不做（二期）

- 服务端存储 / 跨设备同步
- 历史搜索、标签、导出
- token 刷新（官方未提供 refresh_token，一期只处理"过期后重新登录"）

## 3. 关键设计

### 3.1 uid 必须无损解析

官方文档明确：`uid` 是 int64，**可能超过 JavaScript 安全整数范围**，
不能 `JSON.parse` 后再转字符串（精度丢失会让两个用户被认成同一个）。

做法：先拿原始文本，用正则 `"uid"\s*:\s*(\d+)` 提取字符串，**全程不经过 Number**。

### 3.2 记录结构

```ts
interface HistoryRecord {
  id: string;            // crypto.randomUUID()
  createdAt: number;     // 毫秒
  ownerUid: string | null; // 登录用户；未登录为 null
  input: string;         // 原始问题
  answers: Array<{ question: string; answer: string }>;
  cards: SolutionCard[]; // 完整卡片
  candidateCount: number;
  domain: string;
}
```

存储键：`kanshan:history:v1`，值为数组。上限 100 条，超了按时间淘汰最旧。

### 3.3 未登录也能用

- 未登录：历史照常保存，`ownerUid = null`，页面标注「本机记录」
- 登录后：新记录带 uid；列表默认只显示 `ownerUid === 当前uid` 的记录，
  切到「本机记录」时可看未归属的
- 退出登录：只清 cookie，不清本地记录

### 3.4 隐私

- 数据只在浏览器，不上传（这一点写进页面说明）
- 提供「删除单条」与「清空全部」
- 记录里不存原始报错以外的任何账号信息

## 4. 验证方式

| # | 检查 | 判据 |
| --: | :-- | :-- |
| 1 | 历史存取 | 单测：写入/读取/超过 100 条淘汰/损坏数据容错/按 uid 过滤 |
| 2 | uid 无损 | 单测：`969570047710216200` 这类超安全整数范围的 id 解析后与原文一致 |
| 3 | state 校验 | 单测或代码审查：cookie 不匹配时回调拒绝 |
| 4 | 类型与构建 | `tsc --noEmit` exit 0；`next build` exit 0 |
| 5 | 端到端 | 跑一次问诊 → 历史页出现该条 → 详情卡片完整；**额度消耗 0**（用预计算缓存） |
| 6 | 独立测试 agent | 复核上述 1-5 |

## 5. 额度

- 实现与测试：**0 次直答**（历史是读本地、渲染已存卡片）
- 端到端复用预计算缓存

## 6. 风险

- **登录无法端到端验证**：没有 `ZHIHU_OAUTH_APP_ID` / `APP_KEY`，
  只能靠 mock 验证协议与状态机；真实联调要等凭据到位。
- **localStorage 5 MB 上限**：卡片较大会提前触顶，用 100 条上限 + 写入失败提示兜住。
- **换设备即丢**：这是方案 A 的固有限制，文案必须如实。
