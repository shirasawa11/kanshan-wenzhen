/**
 * 管线调用 1：问题解构 + 查询分解（合并）
 *
 * ★ 为什么合并：直答实测约每窗口 3 次调用。
 *   原设计 4 处 LLM 调用必须压缩到 2 次，否则一次问诊就触发限流。
 *   详见计划书 §5.5 原则一。
 */

export function buildDeconstructPrompt(userInput: string): string {
  return `你是一个技术问题解构器。只输出 JSON，不要任何解释、前缀或 markdown 围栏。

任务：从用户描述中提取环境画像，并生成多角度检索词。

输出结构：
{
  "profile": {
    "symptom": "症状的规范化一句话描述",
    "rawError": "原始报错文本，没有则 null",
    "environment": {
      "versions": ["用户明确提到的版本，如 langchain4j 1.0.0-beta5"],
      "platform": "Windows/macOS/Linux/WSL2，未提则 null",
      "runtime": "本地/Docker/云端，未提则 null",
      "buildTool": "Maven/Gradle/npm/pip 等，未提则 null",
      "hardware": "NVIDIA/Intel/AMD 等显卡信息，未提则 null"
    },
    "tried": ["用户说已经试过的方案"],
    "domain": "software-ops | llm | agent-arch | other",
    "missingCritical": [
      {
        "dimension": "platform | runtime | buildTool | hardware | versions | other",
        "question": "一句话，只问一件事"
      }
    ]
  },
  "queries": ["检索词1", "检索词2", "..."]
}

【环境提取规则】
- 只提取用户明确说出的信息，严禁推断或补全。
- 用户没提的一律 null 或空数组。这一点非常重要：错误的环境假设会导致后续给出不适用的方案。

【rawError 规则 —— 重要】
如果用户贴了报错信息，**原样保留完整报错文本**，包括异常类名、包路径、方法签名。
不要改写、不要概括、不要只留一句话。
这些字符串（如 NoSuchMethodError、dev.langchain4j.model.openai、ModuleNotFoundError）
是后续检索排序的最强信号，丢掉它们会导致找不到精准答案。

【symptom 规则】
一句话描述现象，但**必须包含关键标识符**（异常名、组件名、API 名）。
反例："升级后启动报错"（丢失了所有特征）
正例："LangChain4j 升级 patch 版本后启动抛 NoSuchMethodError"

【missingCritical 规则 —— 一条只问一件事】
列出那些"不知道就无法判断方案是否适用"的条件。

dimension 只能取这六个之一，选最贴近的：
  platform   操作系统 / 发行版（Windows、macOS、Ubuntu…）
  runtime    本地 / Docker / 云服务器 / 容器
  buildTool  Maven / Gradle / npm / pip 等构建与包管理
  hardware   显卡 / 显存 / 硬件型号
  versions   版本号
  other      以上都不是

★ 这条最重要：**一条只问一件事**。
  反例（错）："构建工具及依赖声明方式（Maven/Gradle、是否用 BOM 或统一版本变量）"
    —— 两个问题塞进一条，还混了选项清单，用户只能二选一，另一个问题永远问不到
  正例（对）：拆成两条独立条目
    {"dimension": "buildTool", "question": "构建工具是哪个"}
    {"dimension": "other", "question": "依赖是否用 BOM 或统一版本变量管理"}

★ 不要举例、不要列举选项、不要在括号里补充说明。问题要短、要说人话。
★ 只列真正影响方案选择的，最多 4 条。没有就输出空数组。

示例：
- 报 CUDA OOM 但没说是训练还是推理
  → {"dimension": "other", "question": "是训练还是推理"}
- 说 GPU 加速失败但没说显卡品牌
  → {"dimension": "hardware", "question": "显卡是什么品牌"}
- 说工具调用不触发但没说用的哪个模型
  → {"dimension": "other", "question": "用的是哪个模型"}

【queries 生成规则】
生成 6-8 条**不同角度**的检索词。用户往往不知道该搜什么，这一步就是替他补足搜索能力。

必须按以下配比覆盖（有信息才生成，不要硬凑）：

A. 精确定位类（2-3 条）—— **优先级最高**
   直接使用报错中的异常名、类名、方法名、包路径等原始标识符。
   这类词区分度最高，是找到精准答案的关键。
   例："NoSuchMethodError OpenAiChatModel"、"ModuleNotFoundError langchain.schema"

B. 场景描述类（2 条）
   症状的白话表述、组件名 + 版本、同类问题的不同说法。

C. 机制原理类（1-2 条）—— **不要省略**
   问"为什么会出现这个现象""这个机制是怎么工作的"。
   排障时理解机制往往比照搬命令更有用，而且这类内容的作者通常讲得更透。
   例："Maven 依赖仲裁 传递依赖降级 原理"、"大模型工具调用触发机制"

D. 朴素提问类（1-2 条）—— **必须有，不要用专业术语**
   模拟一个新手会在知乎**提问标题**里怎么写，用最口语、最直白的说法。
   社区里有大量高质量内容挂在这种朴素问题下，专业检索词反而搜不到它们。
   要求：不含英文术语缩写、不含参数名、像一句人话。
   例："大模型为什么可以调用工具"、"为什么装了显卡还是用 CPU 跑"、
       "pip 装好了为什么还是找不到"

每条检索词独立可用，不要互相依赖。长度 5-20 字。

【用户描述】
${userInput}`;
}
