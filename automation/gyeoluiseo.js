// CLI: 결의서내역 조회 (읽기 전용)
//   node automation/gyeoluiseo.js [--from 2026-08-01] [--to 2026-08-28] [--keyword 적요] [--dept <부서코드>] [--headless]
// stdout: JSON (headers + rows). 로그는 stderr.
import { runQuery } from './lib/gyeoluiseo.js';
import { cliLog } from './lib/uwin.js';

const log = cliLog; // 개인정보 패턴을 가려 출력 (lib/redact.js)

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
}

await runQuery({
  fromDate: arg('--from') || undefined,
  toDate: arg('--to') || undefined,
  keyword: arg('--keyword') || undefined,
  dept: arg('--dept') || undefined,
}, { onLog: log });
