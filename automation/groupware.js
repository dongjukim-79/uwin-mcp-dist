// CLI: 그룹웨어 조회 — 메일 목록·부서수신함(공문)·공람 문서함. 읽기 전용(문서는 열지 않음).
//   메일    node automation/groupware.js --mail [--folder "받은 편지함"] [--limit 30] [--unread]
//   메일본문 node automation/groupware.js --read <목록번호> [--folder 이름] [--subject 제목일부] [--mark-read] [--confirm-receipt]
//            (열면 읽음 처리 → 원래 안 읽은 메일은 안 읽음으로 되돌림. --mark-read면 읽음으로 둠)
//   기록물   node automation/groupware.js --records [--title 제목일부] [--from/--to YYYY-MM-DD] [--limit 20]
//   공문본문 node automation/groupware.js --record <문서ID> --title <제목일부> [--no-attach]
//            (뷰어를 열어 기록물 열람이력을 남긴 뒤 본문 HWP·첨부를 데이터 폴더 gw-docs/에 받고 로컬 변환)
//   문서함  node automation/groupware.js --docs [--box 부서수신함|공람할문서|공람한문서] [--dept <부서코드>] [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--limit 50]
// stdout: JSON. 로그는 stderr. 기본 헤디드, --headless 시 헤드리스.
import { runMail, runMailRead, runDocBox, runRecords, runRecordRead } from './lib/groupware.js';
import { cliLog, emitResult } from './lib/uwin.js';
import { IS_DIST, DIST_REMOVED_NOTE } from './lib/edition.js';

const has = (name) => process.argv.includes(name);
function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
}

if (has('--mail')) {
  await runMail({ folder: arg('--folder') || '_INBOX', limit: arg('--limit'), unreadOnly: has('--unread') }, { onLog: cliLog });
} else if (has('--read')) {
  await runMailRead({ folder: arg('--folder') || '_INBOX', index: Number(arg('--read')), subject: arg('--subject'), keepUnread: !has('--mark-read'), confirmReceipt: has('--confirm-receipt') }, { onLog: cliLog });
} else if (has('--records')) {
  await runRecords({ title: arg('--title') || '', from: arg('--from'), to: arg('--to'), limit: arg('--limit') }, { onLog: cliLog });
} else if (has('--record') && IS_DIST) {
  emitResult({ ok: false, error: `공문 본문 읽기(--record): ${DIST_REMOVED_NOTE}` });
} else if (has('--record')) {
  await runRecordRead({ docId: arg('--record'), title: arg('--title'), attachments: !has('--no-attach') }, { onLog: cliLog });
} else if (has('--docs')) {
  await runDocBox({ box: arg('--box') || '부서수신함', deptCode: arg('--dept'), from: arg('--from'), to: arg('--to'), limit: arg('--limit') }, { onLog: cliLog });
} else {
  emitResult({ ok: false, error: '사용법: --mail [--folder 이름] [--limit N] [--unread] | --read N [--folder 이름] [--subject 일부] [--mark-read] [--confirm-receipt] | --records [--title 일부] | --record 문서ID --title 일부 [--no-attach] | --docs [--box 부서수신함|공람할문서|공람한문서] [--dept 코드] [--from/--to YYYY-MM-DD]' });
  process.exit(1);
}
