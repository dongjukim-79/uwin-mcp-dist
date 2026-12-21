// ─────────────────────────────────────────────────────────────
//  일일자율점검 [CUC002] — 상태 조회 · 점검 저장 · N/A 처리 · 연차 조회
//  일반행정 > 산업안전 > 안전보건점검 > 일일자율점검
//
//  경계:
//   - 점검자 저장까지만. **[승인]·[승인취소]는 관리감독자 몫이라 누르지 않는다.**
//   - 대상은 로그인한 본인 행만. 목록의 다른 부서원 행은 읽지도 조작하지도 않는다.
//   - N/A 처리는 클릭 즉시 서버 반영(확인창 없음)이고, 되돌리려면 취소 확인창을 거쳐야 한다.
//
//  화면 사실 [L2·L3 확정: 2026-09-21, 당일 점검 저장 + 추석 9/24·25 N/A 실증]
//   - DevExtreme DataGrid + toastui-calendar + axios. 저장프로시저 호출(SpGetData / setData).
//   - 진입 전 레거시 SSO 핸드셰이크 필요 — 아니면 /NUWIN/ 셸로 튕긴다.
//   - 목록 그리드: mainGrid.dataGrid.getDataSource().items() (늦게 채워지면 searchCmd() 후 재시도)
//   - 상세 달력: go_CUC002_S1(row) → 날짜 블록 calendarId = jg_confirm(○)·jg_check(△)·jg_nocheck(Ⅹ)·jg_na(N/A)
//   - **날짜 헤더 span#YYYYMMDD 클릭 = N/A 처리**(점검 등록 아님). 점검 등록은 go_CUC002_P2()로 연다.
//   - 점검 등록 모달(CUC002_P2): #jeomgeom_val_all(G 양호/P 불량/N 해당없음) + [일괄적용] → [저장]
//   - 토·일은 시스템이 미리 N/A로 넣어 둔다 → 평일 공휴일·연차만 N/A 대상.
// ─────────────────────────────────────────────────────────────
import { launch, ensureLogin, saveFailureShot, emitResult, failExit } from './uwin.js';
import { holidayName, weekendName } from './holiday.js';

const BASE = 'https://uwin.ulsan.ac.kr';
export const CUC002_URL = `${BASE}/GEFF/SAHE/C/CUC002.aspx?&UWIN_CD=H&SYSTEM_CD=C&seq=1&pid=UCCUC002&IS_ADMIN=1`;
export const LEAVE_URL = `${BASE}/GEFF/PSNL/K/CAK02U_N.aspx?&UWIN_CD=A&SYSTEM_CD=C&seq=1&pid=AACAC57G&IS_ADMIN=1`;

const noop = () => {};
const STATE = { jg_confirm: '점검완료(○)', jg_check: '책임자미승인(△)', jg_nocheck: '미실시(Ⅹ)', jg_na: '해당없음(N/A)' };
export const todayYmd = () => {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
};

// ── 화면 진입 ────────────────────────────────────────────────
async function openList(context, onLog) {
  const page = await context.newPage();
  await page.setViewportSize({ width: 1900, height: 1100 });
  await ensureLogin(page, { onLog });
  for (let t = 0; t < 20000; t += 500) { // 레거시 SSO 핸드셰이크
    if ((await context.cookies(BASE)).some((c) => c.name === '.UWINAuthCookie')) break;
    await page.waitForTimeout(500);
  }
  for (let i = 1; i <= 4; i++) {
    await page.goto(CUC002_URL, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(noop);
    await page.waitForTimeout(2500);
    if (await page.locator('#yymm').count()) return page;
    onLog(`일일자율점검 진입 튕김(${page.url().slice(0, 60)}) — 재시도 ${i}`);
    await page.waitForTimeout(2000);
  }
  throw new Error('일일자율점검(CUC002) 진입 실패 — 메뉴 권한 또는 세션을 확인하세요');
}

/** 목록에서 로그인한 본인 행을 찾아 상세 달력으로 이동 */
async function openMyCalendar(page, onLog) {
  let rows = [];
  for (let i = 0; i < 6; i++) {
    rows = await page.evaluate(() => {
      try { return mainGrid.dataGrid.getDataSource().items().map((r) => ({ ...r })); } catch { return []; }
    });
    if (rows.length) break;
    await page.evaluate(() => { try { searchCmd(); } catch {} });
    await page.waitForTimeout(3000);
  }
  const me = await page.evaluate(() => userSabean('hagbeon_sabeon'));
  const mine = rows.find((r) => String(r.sabeon) === String(me));
  if (!mine) throw new Error('점검 대상 목록에 본인 행이 없습니다 — 관리부서·점검표 배정을 확인하세요');
  onLog(`점검표 ${mine.jeomgeom_nm} · 실시율 ${mine.silsi_rate}% (완료 ${mine.confirm_cnt} · 미승인 ${mine.mi_seungin_cnt} · 미실시 ${mine.nocheck_cnt})`);
  await page.evaluate((row) => go_CUC002_S1(row), mine);
  await page.waitForTimeout(5000);
  return mine;
}

const blocksOf = (page) => page.evaluate(() => [...document.querySelectorAll('.toastui-calendar-weekday-event-block')]
  .map((b) => ({ ymd: b.getAttribute('data-event-id'), cal: b.getAttribute('data-calendar-id'), text: (b.innerText || '').replace(/\s+/g, ' ').trim() })));

async function dayState(page, ymd) {
  const b = (await blocksOf(page)).find((x) => x.ymd === ymd);
  return b ? { cal: b.cal, state: STATE[b.cal] || b.cal, text: b.text } : { cal: null, state: '기록없음', text: '' };
}

// ── 연차 조회 (근로·휴가 달력 CAK02U_N) ──────────────────────
/** 그 날짜의 휴가(연가·병가·공가 등) 블록. 개인 식별정보는 읽지 않는다. */
export async function readLeave(context, ymd, onLog = noop) {
  const page = await context.newPage();
  try {
    await page.setViewportSize({ width: 1800, height: 1100 });
    await ensureLogin(page, { onLog });
    await page.goto(`${BASE}/NUWIN/`, { waitUntil: 'domcontentloaded' }).catch(noop);
    await page.waitForTimeout(2000);
    let ok = false;
    for (let i = 1; i <= 4; i++) {
      await page.goto(LEAVE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(noop);
      await page.waitForTimeout(3000);
      if (await page.locator('#month').count()) { ok = true; break; }
      onLog(`휴가 달력 진입 튕김 — 재시도 ${i}`);
    }
    if (!ok) return { checked: false, note: '휴가 달력(CAK02U_N) 진입 실패 — 연차 여부는 사용자에게 확인' };
    const wanted = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}`;
    for (let i = 0; i < 12; i++) { // 현재 월에서 과거로 이동하며 해당 월 찾기
      const cur = await page.evaluate(() => document.querySelector('.monthkeyfmt')?.value || '');
      if (cur.startsWith(wanted)) break;
      if (cur && cur < wanted) { await page.locator('.calendar-next').first().click().catch(noop); }
      else { await page.locator('.calendar-prev').first().click().catch(noop); }
      await page.waitForTimeout(3000);
    }
    const blocks = await blocksOf(page);
    const leave = blocks.filter((b) => b.ymd?.startsWith(ymd) && /연가|휴가|반차|병가|공가|대체휴무|보상휴가/.test(b.text));
    return { checked: true, onLeave: leave.length > 0, entries: leave.map((b) => b.text) };
  } catch (e) {
    return { checked: false, note: `휴가 조회 실패(${e.message}) — 연차 여부는 사용자에게 확인` };
  } finally {
    await page.close().catch(noop);
  }
}

// ── 조회: 그날 어떻게 해야 하는지 판단 ───────────────────────
export async function status(env, ymd, { skipLeave = false } = {}) {
  const onLog = env.onLog || noop;
  const page = await openList(env.context, onLog);
  try {
    const mine = await openMyCalendar(page, onLog);
    const day = await dayState(page, ymd);
    const holiday = await holidayName(ymd);
    const weekend = weekendName(ymd);
    const leave = skipLeave ? { checked: false, note: '조회 안 함(--no-leave)' } : await readLeave(env.context, ymd, onLog);

    const restReason = holiday.name || weekend || (leave.onLeave ? `연차(${leave.entries.join(', ')})` : null);
    let action = '점검 필요';
    if (day.cal === 'jg_confirm' || day.cal === 'jg_check') action = '이미 처리됨 — 할 일 없음';
    else if (day.cal === 'jg_na') action = 'N/A 처리됨 — 할 일 없음';
    else if (restReason) action = 'N/A 처리 권장';
    else if (ymd !== todayYmd()) action = day.cal === 'jg_nocheck' ? '지난 날 미실시 — 점검 등록 불가(N/A만 가능)' : '오늘이 아님';

    return {
      date: ymd,
      day: day.state,
      jeomgeomNm: mine.jeomgeom_nm,
      silsiRate: mine.silsi_rate,
      counts: { 완료: mine.confirm_cnt, 미승인: mine.mi_seungin_cnt, 미실시: mine.nocheck_cnt },
      holiday: holiday.name || null,
      weekend,
      leave,
      restReason,
      action,
      warning: holiday.warning || undefined,
    };
  } catch (error) {
    error.screenshot = await saveFailureShot(page, 'jeomgeom-status');
    throw error;
  } finally {
    await page.close().catch(noop);
  }
}

// ── N/A 처리 (휴일·연차) ─────────────────────────────────────
export async function markNA(env, ymd) {
  const onLog = env.onLog || noop;
  const page = await openList(env.context, onLog);
  try {
    await openMyCalendar(page, onLog);
    const before = await dayState(page, ymd);
    if (before.cal === 'jg_na') return { date: ymd, already: true, state: before.state };
    if (before.cal === 'jg_confirm' || before.cal === 'jg_check') {
      throw new Error(`${ymd}는 이미 "${before.state}" — N/A로 덮지 않습니다`);
    }
    const cell = page.locator(`span[id="${ymd}"]`);
    if (!(await cell.count())) throw new Error(`${ymd} 날짜 칸이 달력에 없습니다(다른 달이면 해당 월로 이동 필요)`);
    onLog(`${ymd} N/A 처리 (확인창 없이 즉시 반영)`);
    await cell.first().click();
    await page.waitForTimeout(4000);
    const after = await dayState(page, ymd);
    if (after.cal !== 'jg_na') throw new Error(`N/A 처리 결과가 "${after.state}" — UWIN에서 확인하세요`);
    return { date: ymd, before: before.state, after: after.state, note: '되돌리려면 같은 칸을 다시 클릭해 취소 확인창에서 [예]' };
  } catch (error) {
    error.screenshot = await saveFailureShot(page, 'jeomgeom-na');
    throw error;
  } finally {
    await page.close().catch(noop);
  }
}

// ── 점검 수행 (점검자 저장까지) ──────────────────────────────
/** @param result 'G' 양호 | 'P' 불량 | 'N' 해당없음 — 전 항목 일괄값. 불량이 있으면 사람이 화면에서 항목별로 수정한다. */
export async function runCheck(env, ymd, { result = 'G' } = {}) {
  const onLog = env.onLog || noop;
  if (!['G', 'P', 'N'].includes(result)) throw new Error("result는 G(양호)·P(불량)·N(해당없음) 중 하나");
  const page = await openList(env.context, onLog);
  try {
    const mine = await openMyCalendar(page, onLog);
    const before = await dayState(page, ymd);
    if (before.cal === 'jg_confirm' || before.cal === 'jg_check') {
      return { date: ymd, already: true, state: before.state, note: '이미 점검이 등록돼 있습니다' };
    }
    if (before.cal === 'jg_na') throw new Error(`${ymd}는 N/A 처리된 날입니다 — 점검하려면 화면에서 N/A를 먼저 취소하세요`);
    if (ymd !== todayYmd()) throw new Error(`${ymd}는 오늘이 아닙니다 — 지난 날짜는 점검 등록이 막혀 있습니다(N/A만 가능)`);

    // 날짜 헤더 클릭은 N/A가 되므로, 등록 팝업만 직접 연다
    await page.evaluate(({ d, cd }) => go_CUC002_P2({ jeomgeom_ymd: d, jeomgeom_cd: cd }), { d: ymd, cd: mine.jeomgeom_cd });
    await page.waitForTimeout(6000);
    const fr = page.frames().find((f) => f.url().includes('CUC002_P2'));
    if (!fr) throw new Error('점검 등록 팝업이 열리지 않았습니다');

    await fr.selectOption('#jeomgeom_val_all', result).catch(noop);
    const click = async (label) => {
      const b = fr.locator('.dx-button', { hasText: new RegExp(`^\\s*${label}\\s*$`) }).first();
      if (!(await b.count())) throw new Error(`팝업에 [${label}] 버튼이 없습니다`);
      await b.click();
    };
    await click('일괄적용');
    await page.waitForTimeout(2000);
    const rows = await fr.evaluate(() => [...document.querySelectorAll('.dx-datagrid-rowsview tr.dx-data-row')].map((tr) => {
      const tds = [...tr.querySelectorAll('td')].map((td) => (td.querySelector('input')?.value ?? td.innerText).replace(/\s+/g, ' ').trim());
      return { gb: tds[1], q: tds[2], val: tds[3] };
    }));
    onLog(`점검 항목 ${rows.length}건 일괄 "${{ G: '양호', P: '불량', N: '해당없음' }[result]}"`);
    await click('저장');
    await page.waitForTimeout(3500);
    for (let i = 0; i < 3; i++) { // 확인/알림창이 뜨면 닫는다
      let clicked = false;
      for (const label of ['예', '확인']) {
        for (const f of page.frames()) {
          const l = f.getByText(label, { exact: true });
          const n = await l.count().catch(() => 0);
          for (let k = n - 1; k >= 0; k--) {
            if (await l.nth(k).isVisible().catch(() => false)) { await l.nth(k).click().catch(noop); clicked = true; break; }
          }
          if (clicked) break;
        }
        if (clicked) break;
      }
      if (!clicked) break;
      await page.waitForTimeout(2000);
    }
    await page.waitForTimeout(2500);

    // 달력 재조회로 확인
    await page.goto(CUC002_URL, { waitUntil: 'domcontentloaded' }).catch(noop);
    await page.waitForTimeout(2500);
    const mine2 = await openMyCalendar(page, onLog);
    const after = await dayState(page, ymd);
    if (!['jg_check', 'jg_confirm'].includes(after.cal)) {
      throw new Error(`저장 후 상태가 "${after.state}" — UWIN에서 확인하세요`);
    }
    return {
      date: ymd, before: before.state, after: after.state, items: rows.length,
      result: { G: '양호', P: '불량', N: '해당없음' }[result],
      silsiRate: mine2.silsi_rate,
      note: '점검자 저장까지 완료. 관리감독자 승인은 UWIN에서 별도로 진행됩니다.',
    };
  } catch (error) {
    error.screenshot = await saveFailureShot(page, 'jeomgeom-check');
    throw error;
  } finally {
    await page.close().catch(noop);
  }
}

// ── CLI 러너 ─────────────────────────────────────────────────
async function run(name, fn) {
  const t0 = Date.now();
  const { browser, context, dialogs } = await launch();
  try {
    const r = await fn({ context, dialogs });
    emitResult({ ok: true, ...r, ms: Date.now() - t0 });
    await browser.close();
    process.exit(0);
  } catch (error) {
    await failExit({ name, error, dialogs });
  } finally {
    await browser.close().catch(noop);
  }
}

export const runStatus = (ymd, opts = {}, { onLog = noop } = {}) => run('jeomgeom-status', (env) => status({ ...env, onLog }, ymd, opts));
export const runNA = (ymd, { onLog = noop } = {}) => run('jeomgeom-na', (env) => markNA({ ...env, onLog }, ymd));
export const runCheckCmd = (ymd, opts = {}, { onLog = noop } = {}) => run('jeomgeom-check', (env) => runCheck({ ...env, onLog }, ymd, opts));
