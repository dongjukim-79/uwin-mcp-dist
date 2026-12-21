// ─────────────────────────────────────────────────────────────
//  예시 — 내 메뉴 지도에서 화면 찾기 (my_menu_find)
//  UWIN에 접속하지 않고, L1 "내 업무 지도"가 만든 메뉴 목록(데이터 폴더)만 읽는다.
//  켜는 법: 이 파일을 같은 폴더에 이름 앞의 _ 를 뗀 이름으로 복사하고(예: 내메뉴찾기.js) AI 앱을 다시 켠다.
//  (이 파일은 업데이트 때 덮어써지니 직접 고치지 말고, 복사한 파일을 고친다)
// ─────────────────────────────────────────────────────────────
import { loadProfile, loadMenu, menuPathText } from '../automation/lib/menumap.js';

export function register(api) {
  api.tool('my_menu_find', {
    title: '내 메뉴에서 화면 찾기',
    description: '내 업무 지도(L1)의 메뉴 목록에서 화면 이름 일부로 메뉴 경로와 프로그램 ID를 찾습니다. 어느 소속(신분)에서 보이는 메뉴인지도 알려 줍니다. UWIN에 접속하지 않습니다. 자동화할 화면을 고르거나 "○○ 메뉴 어디 있어?"라는 질문에 씁니다.',
    inputSchema: { keyword: api.z.string().min(1).describe('화면 이름 일부 (예: 예산전용)') },
  }, async ({ keyword }) => {
    const profile = loadProfile();
    const codes = Object.keys(profile?.menus || {});
    if (!codes.length) return api.ok('아직 내 업무 지도가 없습니다 — "내 업무 지도 만들어줘"(menu_scan_start)를 먼저 해 주세요.');
    const hits = new Map(); // 프로그램ID+경로 → 소속 목록
    for (const code of codes) {
      for (const p of loadMenu(code) || []) {
        if (!String(p.name || '').includes(keyword)) continue;
        const key = `${p.id}|${p.path}`;
        if (!hits.has(key)) hits.set(key, { ...p, sosog: [] });
        hits.get(key).sosog.push(code);
      }
    }
    if (!hits.size) return api.ok(`"${keyword}"가 들어간 메뉴가 내 업무 지도에 없습니다 — 권한이 없거나 이름이 다를 수 있습니다.`);
    const lines = [...hits.values()].slice(0, 30)
      .map((h, i) => `${i + 1}. ${menuPathText(h.path)} — 프로그램 ID ${h.id} (소속 ${h.sosog.join(', ')})`);
    return api.ok(`"${keyword}" 메뉴 ${hits.size}건${hits.size > 30 ? ' (앞 30건)' : ''}\n${lines.join('\n')}\n\n화면 구조를 더 보려면 터미널에서: node automation/recon-l2.js --screen <프로그램 ID>`);
  });
}
