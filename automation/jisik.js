// CLI: 지식재산권신고 기본정보 작성  (node automation/jisik.js --json <plan.json> [--dry-run] [--headless])
//   - plan 형식: lib/jisik.js validatePlan 주석
//   - 기본정보 [저장](작성 상태)까지 (ADR-0006). [발명신고] 제출·서명·양도증은 사람이 화면에서.
//   - --dry-run: 끝까지 채우고 저장하지 않고 닫음 (서버에 아무것도 남지 않음)
// 발명자·연구정보: node automation/jisik.js --tabs <신청번호> --json <extra.json> [--dry-run]
//   extra: { inventor: { jibun: 100 }, research: { gwajeKeyword: '과제명 일부', gwajeNo: '교내 과제번호', giyeoRate: 100 } }
// stdout: JSON. 로그는 stderr. 기본 헤디드, --headless 시 헤드리스.
import { runSaveJisik, runSaveJisikTabs } from './lib/jisik.js';
import { cliLog, emitResult } from './lib/uwin.js';

const arg = (n) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : null; };
const jsonPath = arg('--json');
const tabs = arg('--tabs');
const dryRun = process.argv.includes('--dry-run');
if (!jsonPath) {
  emitResult({ ok: false, error: '사용법: --json <plan.json> [--dry-run] | --tabs <신청번호> --json <extra.json> [--dry-run]' });
  process.exit(1);
}
if (tabs) await runSaveJisikTabs(tabs, jsonPath, { onLog: cliLog, dryRun });
else await runSaveJisik(jsonPath, { onLog: cliLog, dryRun });
