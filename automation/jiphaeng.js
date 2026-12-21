// CLI: 예산대비집행실적조회(G) [CCF004] — 산출근거별 예산·추산·잔액과 추산내역. 읽기 전용.
//   실적  node automation/jiphaeng.js --status [--kind 학부|받은예산] [--dept <부서코드>] [--yy 2026] [--suji 수입]
//           학부 = [인쇄(산출근거별) 원단위], 받은예산 = [인쇄(예산집행부서등록현황)]
//   내역  node automation/jiphaeng.js --usage "<--status 결과 행의 usage.params>"
//           추산금액 링크와 같은 리포트 — 결의서/구매요구번호·적요·추산일자·금액
// stdout: JSON. 로그는 stderr. 기본 헤디드, --headless 시 헤드리스.
import { runStatus, runUsage } from './lib/jiphaeng.js';
import { cliLog, emitResult } from './lib/uwin.js';

const has = (name) => process.argv.includes(name);
function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
}

if (has('--status')) {
  await runStatus({ kind: arg('--kind') || '학부', deptCode: arg('--dept'), yy: arg('--yy'), suji: arg('--suji') }, { onLog: cliLog });
} else if (arg('--usage')) {
  await runUsage(arg('--usage'), { onLog: cliLog });
} else {
  emitResult({ ok: false, error: '사용법: --status [--kind 학부|받은예산] [--dept <부서코드>] [--yy 2026] | --usage "<usage.params>"' });
  process.exit(1);
}
