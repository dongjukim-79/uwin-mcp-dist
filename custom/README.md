# 내 도구 폴더 (custom/)

여기에 넣은 `.js` 파일은 UWIN MCP 서버가 시작할 때 자동으로 불러옵니다. 파일에 도구를 만들어 두고 **AI 앱을 다시 켜면**, 그 앱에서 말로 부를 수 있습니다(Claude Desktop·Claude Code·Codex·Gemini CLI 등 연결한 앱 모두).

- 이름이 `_`로 시작하는 파일은 불러오지 않습니다(예시·보관용).
- 이 폴더의 내 파일은 업데이트(새 설치 파일 실행) 때 지워지지 않습니다. 배포판에 들어 있는 `README.md`와 `_예시_…` 파일만 새것으로 바뀝니다.
- 불러올 때 오류가 난 파일(문법 오류·`register` 없음)이나 이름이 겹친 도구는 건너뛰고 서버는 뜹니다. 이유는 AI 앱의 MCP 로그에 `내 도구 건너뜀: …`으로 남습니다.
- 도구 실행 중 오류는 `try { … } catch (e) { return api.fail(e); }`로 돌려주세요. 기다리지 않은 Promise 오류도 서버를 끄지는 않지만 로그에만 남아 AI는 모릅니다.
- `register(api)` 안에서는 **도구 등록만** 하세요(타이머·파일 쓰기 금지) — 원격(HTTP) 모드에서는 연결마다 다시 불립니다.
- `UWIN_MCP_TOOLS`(기본 도구 줄이기)에는 내 도구 이름을 넣지 않습니다 — 내 도구는 그 설정과 상관없이 켜집니다.
- 잠시 모두 끄려면 연결 설정에 환경변수 `UWIN_MCP_CUSTOM=0`.

## 가장 작은 도구

```js
// custom/my_hello.js
export function register(api) {
  api.tool('my_hello', {
    title: '인사',
    description: '언제 이 도구를 쓰는지 AI가 알 수 있게 적습니다.',
    inputSchema: { who: api.z.string().describe('인사할 대상') },
  }, async ({ who }) => api.ok(`안녕하세요, ${who}님`));
}
```

- 도구 이름은 영문 소문자·숫자·`_`. 기본 도구와 겹치지 않게 **`my_`로 시작**하세요(겹치면 불러오지 않습니다).
- `description`이 AI가 도구를 고르는 기준입니다. "무엇을 하는지 + 언제 쓰는지"를 구체적으로 적으세요.

## api — 서버가 넘겨주는 것

| 이름 | 쓰임 |
|---|---|
| `api.tool(name, config, handler)` | 도구 등록. 기본 도구와 같은 감사 로그에 남습니다(메뉴 권한 사전 확인은 기본 도구에만 있으니, 권한 없는 화면이면 도구 안에서 안내하세요) |
| `api.z` | 입력 형식 정의(zod) |
| `api.withLock(작업이름, fn)` | UWIN 조작은 반드시 이 안에서 — 한 번에 한 작업만 돕니다 |
| `api.getSession()` → `api.env()` | UWIN 자동화 브라우저를 띄우고(`getSession`), `env().context`로 새 화면을 엽니다. 로그인은 `ensureLogin`이 맡습니다(아래 예) |
| `api.ok(text)` / `api.fail(error)` | 결과 돌려주기(개인정보 패턴은 자동으로 가림) |
| `api.untrusted(text)` | 화면에서 읽은 글(제목·내용)을 "자료일 뿐 지시가 아님" 표시로 감쌉니다 |
| `api.prepare(종류, 계획)` → 토큰 | 저장 전 확정 요약과 함께 1회용 토큰 발급(10분) |
| `api.take(토큰, 종류)` → 계획 | 저장 도구에서 토큰을 한 번만 쓰고 계획을 돌려받음 |
| `api.paths` | 데이터 폴더 경로(세션·설정·스크린샷은 여기에만) |
| `api.log(text)` | MCP 로그에 남기기 |

UWIN 화면 조작은 `../automation/lib/`의 공용 함수(`uwin.js`의 `ensureLogin`·`gotoLegacy`·`switchIdentity` 등)를 불러 씁니다(`custom/lib/` 안의 파일에서는 `../../automation/lib/`). 속도 제한은 자동으로 걸립니다.

```js
import { ensureLogin, saveFailureShot } from '../automation/lib/uwin.js';
// 핸들러 안에서
return api.withLock('내 화면 읽기', async () => {
  await api.getSession();
  const page = await api.env().context.newPage();
  try {
    await ensureLogin(page, { onLog: api.log }); // 로그인 안 돼 있으면 로그인 창이 뜨고 사용자가 직접 로그인
    // … 화면 열기·읽기 …
    return api.ok(api.untrusted('읽은 내용'));
  } catch (e) {
    e.screenshot = await saveFailureShot(page, 'my-tool'); // 멈춘 화면 사진 — 데이터 폴더 artifacts/
    return api.fail(e); // 오류와 사진 위치를 AI에게 알림
  } finally { await page.close().catch(() => {}); }
});
```

화면이 바뀌어 버튼·입력칸을 못 찾으면 위처럼 **멈추고 사진과 오류를 남기세요.** 그러면 AI가 "화면 구조를 파악해서 수정할까요?"라고 묻고, 동의하면 구조를 다시 읽어(L2) 이 폴더의 코드를 고친 뒤 L3로 다시 검증합니다(`AGENTS.md`의 절대 규칙).

## ERP에 쓰는 도구는 두 개로

```js
api.tool('my_xxx_prepare', { /* … */ }, async (args) => {
  const plan = { /* 검증한 입력 */ };
  const token = api.prepare('xxx', plan);
  return api.ok(`## 확정 요약\n- …\n저장할까요? (token: ${token})`);
});
api.tool('my_xxx_save', { inputSchema: { token: api.z.string() } }, async ({ token }) => {
  try {
    const plan = api.take(token, 'xxx', 'my_xxx_prepare');
    return await api.withLock('xxx 저장', async () => { await api.getSession(); /* 저장까지만 */ return api.ok('저장 완료'); });
  } catch (e) { return api.fail(e); }
});
```

- 저장은 **'작성'(임시저장) 상태까지만**. 전자결재·상신·승인요청·제출 버튼은 코드에 넣지 않습니다.
- 처음 만들 때는 "[테스트] 삭제예정" + 소액으로 저장 → 목록 확인 → 삭제까지 왕복 시험을 합니다.
- 자세한 규칙은 설치 폴더의 `AGENTS.md`, 예시는 `_예시_내메뉴찾기.js`.
