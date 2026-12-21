// CLI: 예산행 잔액 조회  (node automation/budget.js --dept <부서코드> [--headless])
// stdout: { ok, dept, deptName, hoegyeYy, count, rows } JSON. 로그는 stderr.
import { launch, emitResult, failExit } from './lib/uwin.js';
import { cliLog } from './lib/uwin.js';
import { queryBudget } from './lib/budget.js';

const t0 = Date.now();
const log = cliLog; // 개인정보 패턴을 가려 출력 (lib/redact.js)
const deptIdx = process.argv.indexOf('--dept');
const dept = deptIdx >= 0 ? process.argv[deptIdx + 1] : null;
if (!/^\d+$/.test(dept || '')) {
  emitResult({ ok: false, error: '--dept <부서코드>가 필요합니다. 예: node automation/budget.js --dept 12345' });
  process.exit(1);
}

const { browser, context, dialogs } = await launch();
try {
  const r = await queryBudget({ context, dialogs, onLog: log }, dept);
  emitResult({ ok: true, ...r, ms: Date.now() - t0 });
  await browser.close();
  process.exit(0);
} catch (error) {
  await failExit({ name: 'budget', error, dialogs });
} finally {
  await browser.close().catch(() => {});
}
