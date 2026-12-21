// ─────────────────────────────────────────────────────────────
//  내 업무 지도 ①~③ — 프로필(이름·소속) · 신분별 메뉴 목록 · 신분별 예산부서
//  L1 스캔(recon-scan.js)의 앞 단계이자 MCP menu_refresh가 단독으로 부르는 빠른 새로고침(수십 초~몇 분).
//
//  안전: 화면 값 입력·저장 없음. 신분 전환(셸 소속 선택 + 확인 모달)과, 예산부서를 읽으려고 품의 폼·원클릭예산 팝업을
//  열었다 닫는 것만 한다. 끝나면 처음 신분으로 되돌린다.
// ─────────────────────────────────────────────────────────────
import { ensureLogin, listIdentities, switchIdentity, fetchUserHttp } from './uwin.js';
import { captureMenuDuring, collectPrograms, saveMenu, saveProfile } from './menumap.js';
import { readBudgetDepts } from './budget.js';

const noop = () => {};

/**
 * @param env {{context, onLog?}}
 * @param opts {budget?: boolean (기본 true — 신분별 예산부서까지), only?: string[] (이 부서코드 신분만)}
 * @returns {Promise<{user, identities, results: Array<{sosogCd, name, menus?, budgetDepts?, error?}>}>}
 */
export async function buildProfile(env, { budget = true, only = null } = {}) {
  const onLog = env.onLog || noop;
  const page = await env.context.newPage();
  try {
    onLog('① 로그인·소속 목록');
    const firstMenu = await captureMenuDuring(page, () => ensureLogin(page, { onLog }));
    const identities = await listIdentities(page);
    const user = await fetchUserHttp(env.context).catch(() => null);
    const start = identities.find((x) => x.current) || identities[0];
    if (!start) throw new Error('소속 선택 목록을 읽지 못함 — UWIN 첫 화면을 확인하세요');
    saveProfile({ user: user ? { name: user.name } : null, identities: identities.map(({ sosogCd, name, current }) => ({ sosogCd, name, current })) });

    const targets = identities.filter((x) => !only || only.includes(x.sosogCd));
    // 지금 신분을 먼저 — 전환 횟수를 줄인다
    targets.sort((a, b) => (b.sosogCd === start.sosogCd) - (a.sosogCd === start.sosogCd));
    const results = [];
    const budgetDepts = {};
    for (const idt of targets) {
      const r = { sosogCd: idt.sosogCd, name: idt.name };
      try {
        let menu = null;
        if (idt.sosogCd === start.sosogCd && firstMenu) menu = firstMenu;
        else {
          onLog(`② 신분 전환 → ${idt.name}`);
          menu = await captureMenuDuring(page, () => switchIdentity(page, idt.sosogCd, { onLog }));
        }
        if (menu) {
          const progs = collectPrograms(menu);
          saveMenu(idt.sosogCd, progs);
          r.menus = progs.length;
          onLog(`   메뉴 ${progs.length}개`);
        } else r.error = '메뉴 목록 응답을 받지 못함';
        if (budget) {
          onLog('③ 예산부서 목록 (품의 예산 창 — 읽기만)');
          const b = await readBudgetDepts(env);
          if (b.ok) { r.budgetDepts = b.depts; budgetDepts[idt.sosogCd] = b.depts; } else r.budgetNote = b.reason;
        }
      } catch (e) { r.error = e.message.split('\n')[0].slice(0, 160); }
      results.push(r);
    }
    if (budget) saveProfile({ budgetDepts });
    // 처음 신분으로 되돌림
    await switchIdentity(page, start.sosogCd, { onLog }).catch((e) => onLog(`처음 신분으로 되돌리기 실패: ${e.message.split('\n')[0]}`));
    return { user: user ? { name: user.name } : null, identities, results };
  } finally { await page.close().catch(noop); }
}

/** 프로필을 사람이 읽을 요약 줄로 (MCP 응답·보고서 공용, 순수 함수) */
export function profileSummary(p) {
  if (!p) return '아직 내 업무 지도가 없습니다.';
  const lines = [];
  if (p.user?.name) lines.push(`사용자: ${p.user.name}`);
  for (const i of p.identities || []) {
    const bd = p.budgetDepts?.[i.sosogCd];
    const m = p.menus?.[i.sosogCd]?.count;
    lines.push(`${i.current ? '▶' : '·'} 소속 ${i.sosogCd} ${i.name}${m != null ? ` — 메뉴 ${m}개` : ''}`
      + (bd ? `\n    예산부서: ${bd.length ? bd.map((d) => `${d.code} ${d.name}`).join(' / ') : '(목록 없음)'}` : ''));
  }
  if (p.updatedAt) lines.push(`(갱신 ${p.updatedAt.slice(0, 16).replace('T', ' ')})`);
  return lines.join('\n');
}
