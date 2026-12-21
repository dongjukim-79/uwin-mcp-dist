// ─────────────────────────────────────────────────────────────
//  휴가신청 [CAC57G → CAC57U] — 저장('작성' 상태)까지. 전자결재는 사용자가 직접.
//  입력 규칙은 docs/recon-uwin-hyuga.md §5(25종 매트릭스)·§6(저장 왕복) 실측 기준.
//  automation/run-hyuga-apply.js의 저장 부분을 MCP 도구용으로 옮긴 것 (결재창 인계는 하지 않음).
// ─────────────────────────────────────────────────────────────
import { ensureLogin, saveFailureShot } from './uwin.js';

const BASE = 'https://uwin.ulsan.ac.kr';
const LANDING = BASE + '/GEFF/PSNL/C/CAC57G.aspx?&UWIN_CD=A&SYSTEM_CD=C&seq=1&pid=AACAC57G&IS_ADMIN=1';
const MAIN = BASE + '/GEFF/PSNL/C/CAC57U.aspx?1=1&UWIN_CD=A&SYSTEM_CD=C&pid=AACAC57G&seq=1';

// §5 입력 유형 — period: 시작~종료일 / time: 당일+시각 / periodTime: 둘 다
export const HYUGA_TYPES = {
  연가: { kind: 'period', sayu: false }, 병가: { kind: 'period', sayu: true }, 청가: { kind: 'period', sayu: true },
  공가: { kind: 'period', sayu: true }, 보건휴가: { kind: 'period', sayu: true }, 출산휴가: { kind: 'period', sayu: true },
  포상휴가: { kind: 'period', sayu: true }, '유산,사산 휴가': { kind: 'period', sayu: true }, 난임치료휴가: { kind: 'period', sayu: true },
  '가족돌봄휴가(무급)': { kind: 'period', sayu: true }, 배우자출산휴가: { kind: 'period', sayu: true }, 방학특별휴가: { kind: 'period', sayu: true },
  '육아휴직(산단)': { kind: 'period', sayu: true }, '보상휴가(수당지급건)': { kind: 'period', sayu: true },
  반일연가: { kind: 'time', sayu: false }, 지각: { kind: 'time', sayu: false }, 외출: { kind: 'time', sayu: false }, 조퇴: { kind: 'time', sayu: false },
  대체휴가: { kind: 'time', sayu: true }, 보상휴가: { kind: 'time', sayu: true }, 태아검진시간: { kind: 'time', sayu: true },
  '수유시간(유급)': { kind: 'time', sayu: true }, '하계방학(조퇴)': { kind: 'time', sayu: true }, '동계방학(조퇴)': { kind: 'time', sayu: true },
  '임산부 근로시간 단축': { kind: 'periodTime', sayu: true },
};

const DATE_RE = /^\d{4}\.\d{2}\.\d{2}$/;
const TIME_RE = /^(0[89]|1\d|2[0-3]):(00|30)$/; // 화면 선택지: 시 08~23, 분 00/30

/** plan = { gubun, frDate, toDate?, frTime?, toTime?, sayu?, rem? } → 정규화된 plan (오류면 throw) */
export function validatePlan(plan) {
  const t = HYUGA_TYPES[plan.gubun];
  if (!t) throw new Error(`휴가구분 "${plan.gubun}"은(는) 없습니다. 가능: ${Object.keys(HYUGA_TYPES).join(', ')}`);
  const p = { gubun: plan.gubun, frDate: String(plan.frDate || '').trim(), sayu: String(plan.sayu || '').trim(), rem: String(plan.rem || '').trim() };
  if (!DATE_RE.test(p.frDate)) throw new Error(`시작일 형식은 yyyy.MM.dd — ${plan.frDate}`);
  if (t.kind === 'time') p.toDate = p.frDate;
  else {
    p.toDate = String(plan.toDate || p.frDate).trim();
    if (!DATE_RE.test(p.toDate)) throw new Error(`종료일 형식은 yyyy.MM.dd — ${plan.toDate}`);
    if (p.toDate < p.frDate) throw new Error(`종료일(${p.toDate})이 시작일(${p.frDate})보다 앞섭니다.`);
  }
  if (t.kind !== 'period') {
    if (!TIME_RE.test(plan.frTime || '') || !TIME_RE.test(plan.toTime || '')) throw new Error(`${p.gubun}은(는) 시각이 필요합니다 (HH:MM, 시 08~23, 분 00/30) — ${plan.frTime || '?'}~${plan.toTime || '?'}`);
    if (plan.toTime <= plan.frTime) throw new Error(`종료시각(${plan.toTime})이 시작시각(${plan.frTime})보다 늦어야 합니다.`);
    p.frTime = plan.frTime; p.toTime = plan.toTime;
  }
  if (t.sayu && !p.sayu) throw new Error(`${p.gubun}은(는) 휴가사유가 필요합니다.`);
  if (!t.sayu) p.sayu = ''; // 사유 비활성 구분
  p.kind = t.kind;
  return p;
}

export function summaryText(p) {
  const when = p.kind === 'time' ? `${p.frDate} ${p.frTime}~${p.toTime}`
    : `${p.frDate}${p.toDate !== p.frDate ? ` ~ ${p.toDate}` : ''}${p.frTime ? ` (매일 ${p.frTime}~${p.toTime})` : ''}`;
  return [`휴가구분: ${p.gubun}`, `기간: ${when}`, ...(p.sayu ? [`사유: ${p.sayu}`] : []), ...(p.rem ? [`비고: ${p.rem}`] : [])].join('\n');
}

async function openMain(page, onLog) {
  for (let i = 0; i < 3; i++) {
    await page.goto(LANDING, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(2000);
    if ((await page.title()).includes('휴가')) break;
  }
  await page.goto(MAIN, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(2500);
  if (!(await page.locator('#CP1_tbarBtn_Etc2').count())) throw new Error('휴가신청 화면(CAC57U) 진입 실패');
  onLog('휴가신청 화면 진입');
}

/** 목록의 해당 시작일 행들 [{ text, no }] */
async function rowsFor(page, frDate) {
  await page.click('#CP1_tbarBtn_Search').catch(() => {});
  await page.waitForTimeout(2500);
  return page.locator(`#CP1_grdView tr:has-text("${frDate}")`).evaluateAll((trs) => trs.map((tr) => {
    const text = tr.innerText.replace(/\s+/g, ' ').trim();
    return { text, no: (text.match(/J\d{4}A\d+/) || [])[0] || '' };
  }));
}

/** 같은 시작일에 이미 있는 신청 (중복 확인용, 읽기 전용) */
export async function findExisting(env, frDate) {
  const { context } = env; const onLog = env.onLog || (() => {});
  const page = await context.newPage();
  try {
    await ensureLogin(page, { onLog });
    await openMain(page, onLog);
    return await rowsFor(page, frDate);
  } finally { await page.close().catch(() => {}); }
}

/** 저장 → '작성' 상태 행의 신청번호 반환. 전자결재 버튼은 누르지 않는다. */
export async function saveHyuga(env, p) {
  const { context, dialogs } = env; const onLog = env.onLog || (() => {});
  const page = await context.newPage();
  let pop = null;
  try {
    await ensureLogin(page, { onLog });
    await openMain(page, onLog);
    const before = new Set((await rowsFor(page, p.frDate)).map((r) => r.no));

    onLog(`[추가] → ${p.gubun} ${p.frDate}${p.frTime ? ` ${p.frTime}~${p.toTime}` : ''}`);
    [pop] = await Promise.all([context.waitForEvent('page', { timeout: 15000 }), page.click('#CP1_tbarBtn_Etc2')]);
    await pop.waitForLoadState('domcontentloaded');
    await pop.locator('#CP1_ddlHyugaGb').waitFor({ state: 'visible', timeout: 15000 });
    await pop.selectOption('#CP1_ddlHyugaGb', { label: p.gubun });
    await pop.waitForTimeout(2000); // 포스트백 — 구분별 필드 활성화
    await pop.fill('#CP1_calFrDt_dateTextBox', p.frDate);
    if (await pop.evaluate(() => !document.getElementById('CP1_calToDt_dateTextBox')?.disabled)) await pop.fill('#CP1_calToDt_dateTextBox', p.toDate);
    if (p.frTime) {
      if (!(await pop.evaluate(() => !document.getElementById('CP1_ddlFrT')?.disabled))) throw new Error('시간 필드가 비활성입니다 — 휴가구분을 확인하세요.');
      const [fh, fm] = p.frTime.split(':'); const [th, tm] = p.toTime.split(':');
      await pop.selectOption('#CP1_ddlFrT', fh); await pop.selectOption('#CP1_ddlFrM', fm);
      await pop.selectOption('#CP1_ddlToT', th); await pop.selectOption('#CP1_ddlToM', tm);
    }
    if (p.sayu && await pop.evaluate(() => !document.getElementById('CP1_txtSayu')?.disabled)) await pop.fill('#CP1_txtSayu', p.sayu);
    if (p.rem) await pop.fill('#CP1_txtRem', p.rem).catch(() => {});

    const fromIdx = dialogs.length;
    await pop.click('#CP1_tbarBtn_Save');
    await pop.waitForTimeout(4000);
    const msgs = dialogs.slice(fromIdx).map((d) => d.message);
    onLog(`저장 dialog: ${JSON.stringify(msgs)}`);
    const bad = msgs.find((m) => /불가|초과|없습니다|오류|중복|이미/.test(m));
    if (bad) throw new Error(`UWIN이 저장을 거부했습니다: ${bad}`);
    if (!msgs.some((m) => /저장 하였습니다|저장하였습니다/.test(m))) throw new Error(`저장 확인 메시지가 없습니다: ${JSON.stringify(msgs)}`);
    if (!pop.isClosed()) await pop.close().catch(() => {});

    const after = await rowsFor(page, p.frDate);
    const row = after.find((r) => r.no && !before.has(r.no)) || after.find((r) => r.text.includes('작성'));
    return { no: row?.no || '', row: row?.text || '', messages: msgs };
  } catch (e) {
    e.screenshot = await saveFailureShot(pop && !pop.isClosed() ? pop : page, 'hyuga-save').catch(() => null);
    throw e;
  } finally {
    if (pop && !pop.isClosed()) await pop.close().catch(() => {});
    await page.close().catch(() => {});
  }
}
