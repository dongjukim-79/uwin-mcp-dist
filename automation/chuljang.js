// CLI: 출장신청 작성·저장  (node automation/chuljang.js --json <plan.json> [--headless])
//   - 저장 = 진행상태 '출장작성'까지 (ADR-0006). 출장신청 제출은 사람이 화면에서.
// 삭제: node automation/chuljang.js --delete "<출장명 텍스트>"
//   - 목록에 신청번호가 없어 출장명으로 행 식별. '출장작성' 상태만 삭제.
// stdout: JSON. 로그는 stderr. 기본 헤디드, --headless 시 헤드리스.
import { runSaveChuljang, runDeleteChuljang } from './lib/chuljang.js';
import { cliLog } from './lib/uwin.js';
import { emitResult } from './lib/uwin.js';

const log = cliLog; // 개인정보 패턴을 가려 출력 (lib/redact.js)

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
}

const jsonPath = arg('--json');
const delText = arg('--delete');
if (jsonPath) await runSaveChuljang(jsonPath, { onLog: log });
else if (delText) await runDeleteChuljang(delText, { onLog: log });
else {
  emitResult({ ok: false, error: '사용법: --json <plan.json> 또는 --delete "<출장명 텍스트>"' });
  process.exit(1);
}
