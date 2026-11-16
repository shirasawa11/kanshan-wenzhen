# 检索快照（fixtures）

本目录保存知乎开放平台的**原始检索返回**，用途有二：

1. **离线开发素材** —— 避免反复调接口触发频率限制
2. **可复现的证据** —— `cases/` 中每个 case 的 groundTruth 都能追溯到这里的原始数据

采集时间：2026-11-14
采集方式：`zhihu_search`，`Count=10`

| 文件 | 对应查询词 | 关联 case |
| :-- | :-- | :-- |
| `nosuchmethod-howto.json` | NoSuchMethodError 怎么解决 | case-001（主 Demo） |
| `java-llm-dependency-conflict.json` | Java 接入大模型 依赖冲突 启动报错 | case-001 |
| `langchain4j-version-compat.json` | langchain4j 版本兼容 | case-001、case-008 |
| `ollama-startup-failure.json` | ollama 模型跑不起来 端口 连接失败 | case-002 |
| `mcp-server-connect-fail.json` | MCP server 配置 不生效 客户端连不上 | case-003 |
| `cuda-out-of-memory.json` | CUDA out of memory 显存不足 怎么解决 | case-004、case-006 |
| `docker-gpu-nvidia-runtime.json` | docker 容器 GPU 用不了 nvidia runtime | case-005、case-010 |
| `pip-install-conflict.json` | pip install 安装失败 版本冲突 依赖解决 | case-007 |
| `function-calling-not-triggered.json` | function calling 工具调用 不触发 大模型 | case-009 |

## 从这批数据得到的实测结论

- 90 条结果中，`CommentCount>0` 的 17 条，实际返回 `CommentInfoList` 的 15 条 → **评论返回率 88%**
- 权威等级分布：L4 占 54 条、L3 占 25 条、L2 占 11 条
- 多条结果 `AuthorName` 为空字符串 → 前端渲染需兜底

详见 `docs/PLAN.md` §10.7。
