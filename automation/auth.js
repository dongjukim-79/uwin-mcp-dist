// CLI: UWIN 로그인 검증·세션 확보  (node automation/auth.js [--headed] [--dept <부서코드>])
// --dept: 로그인 후 해당 신분(겸직 소속)으로 전환. 이미 그 신분이면 생략.
// stdout: { ok, user, identity?, reused, ms } JSON. 로그는 stderr.
import {
  launch, fetchUserHttp, ensureLogin, switchIdentity, saveSession, emitResult, failExit,
} from './lib/uwin.js';
import { cliLog } from './lib/uwin.js';

const t0 = Date.now();
const log = cliLog; // 개인정보 패턴을 가려 출력 (lib/redact.js)
const deptIdx = process.argv.indexOf('--dept');
const dept = deptIdx >= 0 ? process.argv[deptIdx + 1] : null;
if (deptIdx >= 0 && !/^\d+$/.test(dept || '')) {
  emitResult({ ok: false, error: '--dept 뒤에 부서코드(숫자)가 필요합니다. 예: --dept 12345' });
  process.exit(1);
}

const { browser, context, dialogs, hasState } = await launch();
let page = null;
try {
  // 빠른 경로: 신분 전환이 필요 없으면 페이지를 띄우지 않고 API로 확인만
  // (신분은 서버 세션 + 셸에서만 확인 가능하므로 --dept 시에는 셸 경로로 간다)
  if (!dept && hasState) {
    const cached = await fetchUserHttp(context);
    if (cached) {
      emitResult({ ok: true, user: cached, reused: true, ms: Date.now() - t0 });
      await browser.close();
      process.exit(0);
    }
    log('저장된 세션 만료 — 재로그인 경로');
  }

  page = await context.newPage();
  const user = await ensureLogin(page, { onLog: log });
  let identity;
  if (dept) {
    const r = await switchIdentity(page, dept, { onLog: log });
    identity = { ...r.identity, switched: r.switched };
    if (r.switched) await saveSession(context);
  }
  emitResult({
    ok: true,
    user,
    identity,
    reused: false,
    ms: Date.now() - t0,
  });
  await browser.close();
  process.exit(0);
} catch (error) {
  await failExit({ page, name: 'auth', error, dialogs });
} finally {
  await browser.close().catch(() => {});
}
