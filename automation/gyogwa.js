// CLI: 교과과정등록 (글로컬학사행정 > 교과과정관리 > 교과과정등록, SDB001)
//   목록: node automation/gyogwa.js --list --yy 2027 --identity <신분 부서코드> --sosog <전공코드>
//   저장: node automation/gyogwa.js --json <plan.json> [--max N]
//         plan: { yy, identity, sosog, gaeseol?, jugwan?, items:[{ haggi, code, name?, gwajeong, isu, ganguisil?, jeongong?, juya?, hagnyeon? }] }
//         교과목 한 건씩 [저장]('작성' 상태)까지. 이미 목록에 있는 학기·과목·과정은 건너뜀. [신청]은 사람이 화면에서.
//   삭제: node automation/gyogwa.js --delete <spec.json>   spec: { yy, identity, sosog, items:[{ haggi, code, gwajeong }] } ('작성' 상태만)
// stdout: JSON. 로그는 stderr. 기본 헤디드, --headless 시 헤드리스.
import { runList, runSave, runDelete } from './lib/gyogwa.js';
import { cliLog, emitResult } from './lib/uwin.js';

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
};

if (process.argv.includes('--list')) {
  await runList({ yy: arg('--yy'), identity: arg('--identity'), sosog: arg('--sosog') }, { onLog: cliLog });
} else if (arg('--json')) {
  await runSave(arg('--json'), { onLog: cliLog, maxItems: Number(arg('--max') || 0) });
} else if (arg('--delete')) {
  await runDelete(arg('--delete'), { onLog: cliLog });
} else {
  emitResult({ ok: false, error: '사용법: --list --yy <년도> --identity <신분코드> --sosog <전공코드> | --json <plan.json> [--max N] | --delete <spec.json>' });
  process.exit(1);
}
