// ─────────────────────────────────────────────────────────────
//  경조사게시판 (원스탑 › 교직원복지 › 상조회·연금 › 경조사게시판, CIC05U) 글쓰기 폼 채우기
//
//  화면 구조 [2026-11-28 정찰]:
//   목록 CIC05U  — [등록] #CP1_tbBtn2_New → 같은 탭에서 CIC05U_02(board_gb=A38099) 작성 폼
//   작성 폼      — 게시기간 #CP1_dpkStart_dateTextBox ~ #CP1_dpkEnd_dateTextBox (yyyy.mm.dd)
//                  제목 #CP1_txtJemog (최대 100자)
//                  본문 NamoSE CrossEditor(전역 CrossEditor) — SetBodyValue(html)
//                       [저장]의 onclick GetValue()가 GetBodyValue()를 #CP1_editorValue로 옮긴 뒤 포스트백
//                  [저장] #CP1_tbarBtn_Save · [취소] #CP1_tbarBtn_Cancel · [목록] #CP1_ExToolBar2_List
//
//  경계: 게시판 글은 저장 즉시 전 교직원에게 공개된다. 그래서 이 도구는 폼만 채우고
//  [저장]은 누르지 않는다 — 창을 띄워 두고 사용자가 내용을 확인한 뒤 직접 저장한다.
// ─────────────────────────────────────────────────────────────
import { ensureLogin, saveFailureShot } from './uwin.js';

const BASE = 'https://uwin.ulsan.ac.kr';
export const LIST_URL = BASE + '/GEFF/GENA/C/CIC05U.aspx?&UWIN_CD=A&SYSTEM_CD=C&seq=1&pid=PACIC05U&IS_ADMIN=1';
// 원스탑(A계열) 진입 튕김 복구용 경유지 [12차 정찰]
const DETOUR_URL = BASE + '/GEFF/PSNL/C/CAC27G.aspx?&UWIN_CD=A&SYSTEM_CD=C&seq=1&pid=AACAC27G&IS_ADMIN=1';
const TITLE_MAX = 100;

// "2026-12-05" · "2026.12.05" · "20261205" → "2026.12.05" (잘못된 날짜는 오류)
export function normalizeDate(s, label) {
  const m = String(s).trim().match(/^(\d{4})[-./]?(\d{1,2})[-./]?(\d{1,2})$/);
  if (!m) throw new Error(`${label} 형식 오류: "${s}" (예: 2026-12-05)`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) throw new Error(`${label}가 없는 날짜입니다: "${s}"`);
  return `${y}.${String(mo).padStart(2, '0')}.${String(d).padStart(2, '0')}`;
}

// 평문 본문 → 편집기용 HTML (줄바꿈 유지, 태그는 글자로 표시)
export function bodyToHtml(text) {
  const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  // 줄 앞 공백·연속 공백은 HTML에서 하나로 합쳐지므로 &nbsp;로 바꿔 들여쓰기를 유지한다
  const keepSpaces = (t) => esc(t).replace(/^ +/, (m) => '&nbsp;'.repeat(m.length)).replace(/ {2,}/g, (m) => '&nbsp;'.repeat(m.length));
  return String(text).replace(/\r\n?/g, '\n').split('\n').map((line) => `<p>${line ? keepSpaces(line) : '&nbsp;'}</p>`).join('');
}

// plan: { title, body, startDate?(기본 화면값=오늘), endDate? }
export function validatePlan(plan) {
  const errors = [];
  const title = String(plan.title || '').trim();
  const body = String(plan.body || '').trim();
  if (!title) errors.push('제목 누락');
  if (title.length > TITLE_MAX) errors.push(`제목이 ${TITLE_MAX}자를 넘습니다(${title.length}자)`);
  if (!body) errors.push('본문 누락');
  if (errors.length) throw new Error(`plan 오류: ${errors.join(' / ')}`);
  const startDate = plan.startDate ? normalizeDate(plan.startDate, '게시 시작일') : null;
  const endDate = plan.endDate ? normalizeDate(plan.endDate, '게시 종료일') : null;
  if (startDate && endDate && endDate < startDate) throw new Error(`게시 종료일(${endDate})이 시작일(${startDate})보다 앞섭니다`);
  return { title, body, startDate, endDate };
}

async function openList(page, onLog) {
  for (let i = 0; i < 4; i++) {
    await page.goto(LIST_URL, { waitUntil: 'load', timeout: 40000 }).catch(() => {});
    await page.waitForTimeout(2500);
    if (await page.locator('#CP1_tbBtn2_New').count()) return;
    onLog(`목록 진입 튕김(${page.url().slice(0, 55)}) — A계열 경유 후 재시도 ${i + 1}`);
    await page.goto(DETOUR_URL, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(2000);
  }
  throw new Error('경조사게시판(CIC05U) 진입 실패 — 셸로 계속 튕김');
}

// 작성 폼을 열어 채우고, 창을 열어 둔 채 돌아온다 ([저장]은 누르지 않음)
export async function fillGyeongjosa(env, plan) {
  const { context } = env;
  const onLog = env.onLog || (() => {});
  let page = null;
  try {
    page = await context.newPage();
    await ensureLogin(page, { onLog });
    await openList(page, onLog);

    onLog('작성 폼 진입 ([등록] → CIC05U_02)');
    await page.click('#CP1_tbBtn2_New');
    await page.locator('#CP1_txtJemog').waitFor({ state: 'visible', timeout: 20000 });

    // CrossEditor 초기화 대기 (OnInitCompleted 이후 GetBodyValue/SetBodyValue 사용 가능)
    await page.waitForFunction(
      () => typeof window.CrossEditor?.SetBodyValue === 'function' && typeof window.CrossEditor?.GetBodyValue === 'function',
      null, { timeout: 30000 },
    ).catch(() => { throw new Error('본문 편집기(CrossEditor)가 30초 안에 준비되지 않음'); });
    await page.waitForTimeout(1500);

    if (plan.startDate) await page.fill('#CP1_dpkStart_dateTextBox', plan.startDate);
    if (plan.endDate) await page.fill('#CP1_dpkEnd_dateTextBox', plan.endDate);
    await page.fill('#CP1_txtJemog', plan.title);

    const html = bodyToHtml(plan.body);
    await page.evaluate((h) => {
      window.CrossEditor.SetBodyValue(h);
      const hidden = document.getElementById('CP1_editorValue');
      if (hidden) hidden.value = h; // 편집기가 다시 그려져도 같은 본문으로 초기화되게
    }, html);
    await page.waitForTimeout(800);

    // 반영 확인 (화면에서 읽은 값)
    const filled = await page.evaluate(() => ({
      start: document.getElementById('CP1_dpkStart_dateTextBox')?.value ?? '',
      end: document.getElementById('CP1_dpkEnd_dateTextBox')?.value ?? '',
      title: document.getElementById('CP1_txtJemog')?.value ?? '',
      bodyLen: (window.CrossEditor?.GetBodyValue?.() || '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, '').trim().length,
    }));
    if (filled.title !== plan.title) throw new Error('제목이 폼에 반영되지 않음');
    if (!filled.bodyLen) throw new Error('본문이 편집기에 반영되지 않음');
    if (plan.endDate && filled.end !== plan.endDate) throw new Error(`게시 종료일 미반영 (화면값 "${filled.end}")`);

    await page.bringToFront().catch(() => {});
    onLog('작성 폼 채우기 완료 — [저장]은 누르지 않고 창을 열어 둠');
    return { ...filled, url: page.url() };
  } catch (error) {
    error.screenshot = await saveFailureShot(page, 'gyeongjosa-fill');
    await page?.close().catch(() => {}); // 실패하면 반쯤 채운 폼은 닫는다 (저장 전이라 서버 기록 없음)
    throw error;
  }
  // 성공 시에는 page를 닫지 않는다 — 사용자가 확인하고 직접 [저장]
}
