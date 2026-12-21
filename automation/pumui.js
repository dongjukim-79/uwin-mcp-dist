// CLI: 품의 작성·저장  (node automation/pumui.js --json <plan.json> [--headless])
//   - 정형 6종: plan.type = 소모품비(기본)·다과비·간담회비·회의비·인쇄·기념품비
//   - 비정형:   plan.type = 비정형품의서(지출)·비정형품의서(환불)·비정형 — 헤더+lines 배열
// 삭제: node automation/pumui.js --delete <품의번호> [--dept <부서코드>] [--type 비정형]
//   - 비정형은 라인까지 지우는 폼 경로, 그 외엔 목록 경로
// stdout: JSON. 로그는 stderr. 기본 헤디드, --headless 시 헤드리스.
import fs from 'node:fs';
import { cliLog } from './lib/uwin.js';
import { runSave, runDelete } from './lib/jeonghyeong.js';
import { runSaveBijeonghyeong, runDeleteBijeonghyeong } from './lib/bijeonghyeong.js';
import { emitResult } from './lib/uwin.js';

const log = cliLog; // 개인정보 패턴을 가려 출력 (lib/redact.js)

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
}

const BIJEONG = /^비정형/;
const jsonPath = arg('--json');
const delNo = arg('--delete');
if (jsonPath) {
  const type = (JSON.parse(fs.readFileSync(jsonPath, 'utf8')).type || '소모품비');
  if (BIJEONG.test(type)) await runSaveBijeonghyeong(jsonPath, { onLog: log });
  else await runSave(jsonPath, { onLog: log });
} else if (delNo) {
  if (BIJEONG.test(arg('--type') || '')) await runDeleteBijeonghyeong(delNo, arg('--dept'), { onLog: log });
  else await runDelete(delNo, arg('--dept'), { onLog: log });
} else {
  emitResult({ ok: false, error: '사용법: --json <plan.json> 또는 --delete <품의번호> [--dept <부서코드>] [--type 비정형]' });
  process.exit(1);
}
