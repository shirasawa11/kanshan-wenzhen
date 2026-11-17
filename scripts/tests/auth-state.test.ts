/**
 * OAuth state 判定与重定向构造（2026-11-17 两轮测试 agent 的必修项）
 *
 * 覆盖：
 *   1. `decideOAuthState` 四种情况：无 cookie / 不一致 / 一致 / 未回传
 *   2. `redirectWithCookies` 能在 302 上写**多条** Set-Cookie
 *      （`Response.redirect()` 的 headers 是 immutable，追加会抛错——这正是登录 500 的根因）
 *   3. `authorizeUrl` 真的把 state 放进授权 URL（否则 CSRF 校验永不执行）
 *
 * 全部纯本地，**不消耗任何额度、不访问网络**。
 */
import { decideOAuthState } from '../../src/lib/zhihu/oauth';
import { authorizeUrl } from '../../src/lib/zhihu/oauth';
import { redirectWithCookies } from '../../src/lib/http/redirect';

process.env.ZHIHU_OAUTH_APP_ID ||= 'test-app-id';

const rows: Array<[string, boolean, string]> = [];

function main() {
  // ---- 1. state 判定 ----
  {
    const noCookie = decideOAuthState(undefined, 'abc');
    const mismatch = decideOAuthState('abc', 'def');
    const match = decideOAuthState('abc', 'abc');
    const noReturn = decideOAuthState('abc', null);
    rows.push([
      'state 判定：无 cookie 拒绝 / 不一致拒绝 / 一致通过 / 未回传放行并告警',
      noCookie.ok === false &&
        mismatch.ok === false &&
        match.ok === true &&
        match.warned === false &&
        noReturn.ok === true &&
        noReturn.warned === true,
      `无cookie=${noCookie.ok ? '通过' : '拒绝'}，不一致=${mismatch.ok ? '通过' : '拒绝'}，` +
        `一致=${match.ok ? `通过(warn=${match.warned})` : '拒绝'}，未回传=${noReturn.ok ? `通过(warn=${noReturn.warned})` : '拒绝'}`,
    ]);
  }

  // ---- 2. 302 + 多条 Set-Cookie ----
  {
    const res = redirectWithCookies('http://x/history?oauth=ok', ['a=1; Path=/', 'b=2; Path=/']);
    const cookies = res.headers.getSetCookie();
    rows.push([
      '302 重定向能同时写多条 Set-Cookie（不再抛 immutable）',
      res.status === 302 &&
        res.headers.get('location') === 'http://x/history?oauth=ok' &&
        cookies.length === 2,
      `status=${res.status}，location=${res.headers.get('location')}，Set-Cookie=${cookies.length} 条`,
    ]);
  }

  // ---- 3. 授权 URL 必须带 state ----
  {
    const url = new URL(authorizeUrl('http://localhost:3000/api/auth/callback', 'abc123'));
    const noState = new URL(authorizeUrl('http://localhost:3000/api/auth/callback'));
    rows.push([
      'authorizeUrl 把 state 放进授权 URL（否则 CSRF 校验永不执行）',
      url.searchParams.get('state') === 'abc123' && noState.searchParams.get('state') === null,
      `带 state=${url.searchParams.get('state')}，不带 state=${noState.searchParams.get('state')}`,
    ]);
  }

  let pass = 0;
  for (const [name, ok, detail] of rows) {
    if (ok) pass++;
    console.log(`${ok ? '✓' : '✗'} ${name}`);
    console.log(`   ${detail}`);
  }
  console.log(`\n${pass}/${rows.length} 通过`);
  if (pass !== rows.length) process.exitCode = 1;
}

main();
