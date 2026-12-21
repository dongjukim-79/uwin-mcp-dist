// CLI: 출입권한신청 작성  (node automation/chulip.js --json <plan.json> [--headless])
//   - plan: { building(건물명 키워드), room(호실 키워드), sayu(사유) }
//   - 호실추가('작성' 상태)까지 (ADR-0006). 전자결재부터는 사람이 화면에서.
// 삭제: node automation/chulip.js --delete "<사유 등 행 식별 텍스트>"
// stdout: JSON. 로그는 stderr. 기본 헤디드, --headless 시 헤드리스.
import { runSaveChulip, runDeleteChulip } from './lib/chulip.js';
import { cliLog } from './lib/uwin.js';
import { emitResult } from './lib/uwin.js';

const log = cliLog; // 개인정보 패턴을 가려 출력 (lib/redact.js)

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
}

const jsonPath = arg('--json');
const delText = arg('--delete');
if (jsonPath) await runSaveChulip(jsonPath, { onLog: log });
else if (delText) await runDeleteChulip(delText, { onLog: log });
else {
  emitResult({ ok: false, error: '사용법: --json <plan.json> 또는 --delete "<행 식별 텍스트>"' });
  process.exit(1);
}
