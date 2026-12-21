// CLI: 예산신청(G) 조회 (일반행정 > 예산관리 > 예산요구관리 > 예산신청(G), CCB010) — 읽기 전용
//   node automation/yesansincheong.js --dept <예산부서코드> [--yy 2027] [--jageob "본예산 신청"] [--no-detail] [--headless]
//   - grid: 예산요구번호별(계정·세목·예산구분 합계) 신청금액
//   - yogu: 예산요구현황(회계·예산구분별 수입/지출) + 전자결재 상태 문구
//   - report: 예산신청서 리포트의 적요·산출근거·신청금액 행 (+ 합계 대조 check). --no-detail이면 생략
// stdout: JSON. 로그는 stderr. 기본 헤디드, --headless 시 헤드리스.
import { runQuery } from './lib/yesansincheong.js';
import { cliLog, emitResult } from './lib/uwin.js';

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
};

if (!arg('--dept')) {
  emitResult({ ok: false, error: '사용법: --dept <예산부서코드> [--yy <년도>] [--jageob "본예산 신청"|"추경1차 신청"…] [--no-detail] [--headless]' });
  process.exit(1);
}
await runQuery({
  deptCode: arg('--dept'), yy: arg('--yy') || undefined, jageob: arg('--jageob') || undefined,
  detail: !process.argv.includes('--no-detail'),
}, { onLog: cliLog });
