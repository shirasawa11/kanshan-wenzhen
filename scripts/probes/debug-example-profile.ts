import { deconstruct } from '../../src/lib/pipeline';

/** 排查：示例输入中用户已提 Spring Boot / Maven 相关信息，是否被正确解构 */
async function main() {
  const EXAMPLE = `Spring Boot 项目接入 LangChain4j，之前跑得好好的，就升了一个 patch 版本，代码一行没改，重启直接报错：

Caused by: java.lang.NoSuchMethodError:
    dev.langchain4j.model.openai.OpenAiChatModel.<init>(Ldev/langchain4j/model/openai/OpenAiChatModel$Builder;)V
    at dev.langchain4j.spring.boot.starter...ChatModelAutoConfig

完全不知道哪里出了问题。`;

  const { profile } = await deconstruct(EXAMPLE);
  console.log('解构结果：');
  console.log('  platform :', profile.environment.platform);
  console.log('  buildTool:', profile.environment.buildTool);
  console.log('  runtime  :', profile.environment.runtime);
  console.log('  versions :', profile.environment.versions);
  console.log('  domain   :', profile.domain);
  console.log('  missing  :', profile.missingCritical);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
