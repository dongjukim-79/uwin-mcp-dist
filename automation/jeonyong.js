// CLI: 예산전용신청(G) [CCD005] — 저장은 '미요청' 상태까지. 승인요청·전자결재는 하지 않는다 (ADR-0006).
//   조회  node automation/jeonyong.js --lines [--dept <부서코드>] [--account 4223-01 --yesan 배정 [--danwi A01]]
//           부서 예산 목록(전용 가능 여부 포함). --account를 주면 그 세목의 산출근거적요 목록까지
//   목록  node automation/jeonyong.js --list --kind <적요전용|세목전용|항목전용|관전용> [--dept <부서코드>]
//   저장  node automation/jeonyong.js --json <plan.json> [--dry-run]
//           --dry-run: 첫 [저장] 직전까지만 입력해 보고 아무것도 쓰지 않는다
//   삭제  node automation/jeonyong.js --delete <신청번호> --kind <종류> [--dept <부서코드>]   (미요청 건만)
// stdout: JSON. 로그는 stderr. 기본 헤디드, --headless 시 헤드리스.
import { runSave, runDelete, runLines, runList } from './lib/jeonyong.js';
import { cliLog } from './lib/uwin.js';
import { emitResult } from './lib/uwin.js';

const log = cliLog; // 개인정보 패턴을 가려 출력 (lib/redact.js)
const has = (name) => process.argv.includes(name);
function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
}

if (arg('--json')) {
  await runSave(arg('--json'), { onLog: log, dryRun: has('--dry-run') });
} else if (arg('--delete')) {
  await runDelete(arg('--delete'), arg('--kind'), arg('--dept'), { onLog: log });
} else if (has('--lines')) {
  await runLines({ deptCode: arg('--dept'), account: arg('--account'), yesanGb: arg('--yesan'), danwi: arg('--danwi') }, { onLog: log });
} else if (has('--list')) {
  await runList(arg('--kind') || '적요전용', arg('--dept'), { onLog: log });
} else {
  emitResult({ ok: false, error: '사용법: --lines [--account 4223-01 --yesan 배정] | --list --kind <종류> | --json <plan.json> [--dry-run] | --delete <신청번호> --kind <종류>' });
  process.exit(1);
}
