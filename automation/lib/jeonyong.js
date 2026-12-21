// ─────────────────────────────────────────────────────────────
//  예산전용신청(G) [CCD005] — 조회 · 저장(미요청 상태까지) · 삭제
//  일반행정 > 예산관리 > 예산사용관리 > 예산전용신청(G)
//
//  경계 (ADR-0006): 자동화는 **저장까지만**. [승인요청]·전자결재는 어떤 경우에도 누르지 않는다
//  — 이 파일은 명시한 id의 버튼만 클릭하며, 알림창에 승인·결재 문구가 보이면 즉시 중단한다.
//
//  화면 사실 [L2·L3 확정: 2026-09-20, 적요전용·세목전용 저장→확인→삭제 왕복]
//   - DevExpress(ASPx) 기반 GUWIN 화면. 컨트롤이 전역 JS 객체(gridView2_3 등)로 노출된다.
//   - 진입 전 셸의 레거시 SSO 핸드셰이크(.UWINAuthCookie 발급)가 끝나야 한다 — 아니면 Default.aspx?ReturnUrl 빈 페이지.
//   - 모달이 1280px보다 넓어 우측 버튼이 화면 밖으로 밀린다 → 뷰포트 1900 필수.
//   - 알림·확인창은 DOM(JS dialog 아님): "저장 하시겠습니까?" [예] → "추가 N건 정상 처리 되었습니다" [확인].
//   - 전출/적요 그리드(gridView2_3)의 기존 행은 편집 불가. [추가]한 새 행에만 적요·산출근거(±원단위)를 넣고
//     돋보기(산출근거 조회 팝업)로 대상 산출근거적요를 고른다. 금액·합계는 화면이 계산한다.
//   - 적요전용: 한 탭에서 같은 세목의 적요끼리 증감(합계 0 필수). 그 외: 전출 저장 → 전입 저장의 2단계.
//   - 세목전용의 전입 탭은 계정과목·단위사업·예산구분이 전출 값으로 잠기고 세목만 고른다.
//   - 관·항목전용도 2026-09-21 저장→목록 확인→삭제 왕복 검증 완료(소액 10,000원, 예산 원상복구 확인).
//   - [L3 2026-12-07] 한 신청에 전출 세목 여러 개: 전출 저장 후 신청 탭의 [전출 예산 추가]를 다시 누르면 같은 신청번호에
//     이어 붙는다(세목전용 4223-09·4223-01 → 4223-03, 10,000원 저장→목록 1건 3행 확인→삭제). 전입 탭은 첫 전출 값으로 잠긴다.
//     신청 가능 기간 제한에도 9월 하순 저장이 됐다 — 기간 통제는 승인 단계에 있는 것으로 보인다(미확인).
//   - 조회 직후 그리드가 '로딩중'이면 0행으로 읽힌다 → selectKind가 waitGridLoaded로 대기(2026-09-21 삭제 실패 수정).
// ─────────────────────────────────────────────────────────────
import fs from 'node:fs';
import { launch, ensureLogin, switchIdentity, saveFailureShot, emitResult, failExit } from './uwin.js';
import { calcValue } from './calc.js';

const BASE = 'https://uwin.ulsan.ac.kr';
export const CCD005_URL = BASE + '/GUWIN/GEFF/GBUDG/D/CCD005.aspx?&UWIN_CD=H&SYSTEM_CD=C&seq=1&pid=CDCCD005&IS_ADMIN=1';

// 전용 종류 → 메인 화면 콤보 값 · 모달 hwamyeon_gb
export const KINDS = {
  적요전용: { gb: '적요전용', gy: null, hw: 'H17004' },
  세목전용: { gb: '계정코드전용', gy: '계정(세목)전용', hw: 'H22003' },
  항목전용: { gb: '계정코드전용', gy: '계정(항,목)전용', hw: 'H22002' },
  관전용: { gb: '계정코드전용', gy: '계정(관)전용', hw: 'H22001' },
};
// 전용 가능 예산구분 (지침서: 일반·배정·일괄배정. 이월·수입대체는 재배정신청(G) 대상)
const TRANSFERABLE = /^(일반|배정|일괄배정)/;

const SEL = {
  marker: '#CP1_btnAdd2', retrieve: '#CP1_btnRetrieve', add: '#CP1_btnAdd2', del: '#CP1_btnSave2',
  tabOut: '#CP1_sincheongPage_btnjeonchul', // 적요전용에서는 같은 id가 [적요전용등록]
  tabIn: '#CP1_sincheongPage_btnjeonib',
  outAdd: '#btnAdd', outSave: '#CP1_jeonchulPage_Button1',
  inAdd: '#CP1_jeonibPage_btnAdd', inSave: '#CP1_jeonibPage_btnSave',
  list: '#btnList',
};

// ── plan 검증 ────────────────────────────────────────────────
//  { kind, deptCode?, reason?,
//    from: { gwamog, semog, yesanGb, danwi?, saeob?, lines: [{ jeogyo, calc, amount, target }] }
//          또는 그런 객체의 배열 — 세목·항목·관전용은 한 신청에 전출 세목 여러 개 (2026-12-07),
//    to:   { gwamog, semog, danwi?, yesanGb?, hoegye?, lines: [...] } }   ← 적요전용은 to 없음(from.lines에 ±를 함께)
// 산출근거 계산은 lib/calc.js (eval 없이 — 크롬 확장·앱 어디서나 같은 결과)

/** plan.from을 늘 배열로 (객체 하나도 받는다) */
export const fromsOf = (plan) => (Array.isArray(plan?.from) ? plan.from : plan?.from ? [plan.from] : []);

export function validatePlan(plan) {
  const errors = [];
  if (!KINDS[plan.kind]) errors.push(`kind는 ${Object.keys(KINDS).join('·')} 중 하나`);
  const chk = (side, name) => {
    if (!side) { errors.push(`${name} 누락`); return []; }
    for (const k of ['gwamog', 'semog']) if (!side[k]) errors.push(`${name}.${k} 누락`);
    if (!Array.isArray(side.lines) || !side.lines.length) { errors.push(`${name}.lines 누락`); return []; }
    side.lines.forEach((l, i) => {
      for (const k of ['jeogyo', 'calc', 'target']) if (!l[k]) errors.push(`${name}.lines[${i}].${k} 누락`);
      if (!Number.isInteger(l.amount) || l.amount === 0) errors.push(`${name}.lines[${i}].amount는 0이 아닌 정수(원)`);
      else if (calcValue(l.calc) !== l.amount) errors.push(`${name}.lines[${i}]: 산출근거 "${l.calc}" 계산값 ${calcValue(l.calc)} ≠ amount ${l.amount}`);
      if (/[×xX]/.test(String(l.calc))) errors.push(`${name}.lines[${i}].calc: 곱셈기호는 * 만 사용`);
    });
    return side.lines;
  };
  const froms = fromsOf(plan);
  const many = Array.isArray(plan.from);
  if (!plan.from || (many && !froms.length)) errors.push('from 누락');
  const from = froms.flatMap((f, i) => {
    const name = many ? `from[${i}]` : 'from';
    if (!f.yesanGb) errors.push(`${name}.yesanGb 누락 (예: 배정·일반·일괄배정)`);
    else if (!TRANSFERABLE.test(f.yesanGb)) errors.push(`${name} 예산구분 "${f.yesanGb}"은 전용 대상이 아님 — 이월·수입대체예산은 재배정신청(G) 메뉴`);
    return chk(f, name);
  });
  if (froms.length > 1) {
    const keys = froms.map((f) => `${f.gwamog}-${f.semog}/${String(f.yesanGb).replace(/예산$/, '')}/${f.danwi || ''}/${f.saeob || ''}`);
    if (new Set(keys).size !== keys.length) errors.push('같은 전출 예산행이 from에 두 번 있음 — 한 블록의 lines로 합치세요');
    if (new Set(froms.map((f) => String(f.yesanGb).replace(/예산$/, ''))).size > 1) errors.push('전출 예산구분이 서로 다름 — 전입 탭의 예산구분은 하나로 잠긴다');
  }
  const sum = (ls) => ls.reduce((n, l) => n + (l.amount || 0), 0);
  if (plan.kind === '적요전용') {
    if (froms.length > 1) errors.push('적요전용은 한 세목 안에서만 — from은 하나');
    if (plan.to) errors.push('적요전용은 to 없이 from.lines에 전출(−)·전입(+)을 함께 적는다');
    if (from.length && sum(from) !== 0) errors.push(`적요전용은 금액 합계가 0이어야 함 (현재 ${sum(from)})`);
    if (from.length && !(from.some((l) => l.amount < 0) && from.some((l) => l.amount > 0))) errors.push('적요전용은 전출(−)과 전입(+) 줄이 모두 필요');
  } else if (KINDS[plan.kind]) {
    const to = chk(plan.to, 'to');
    if (from.some((l) => l.amount > 0)) errors.push('from.lines는 모두 음수(전출)');
    if (to.some((l) => l.amount < 0)) errors.push('to.lines는 모두 양수(전입)');
    if (from.length && to.length && sum(from) + sum(to) !== 0) errors.push(`전출 합계(${sum(from)})와 전입 합계(${sum(to)})가 일치하지 않음`);
    if (plan.kind === '세목전용' && plan.to) {
      if (froms.some((f) => f.gwamog !== plan.to.gwamog)) errors.push('세목전용은 계정과목이 같아야 함 (다르면 항목전용·관전용)');
      if (froms.some((f) => f.semog === plan.to.semog)) errors.push('세목이 같으면 적요전용');
    }
  }
  for (const l of from) if (l.amount < 0 && l.target === '신규') errors.push('전출(−) 줄의 target은 기존 산출근거적요여야 함 (신규 불가)');
  if (errors.length) throw new Error(`plan 오류: ${errors.join(' / ')}`);
  return plan;
}

export function loadPlan(jsonPath) {
  return validatePlan(JSON.parse(fs.readFileSync(jsonPath, 'utf8')));
}

// ── 화면 공용 ────────────────────────────────────────────────
const noop = () => {};

/** 셸의 레거시 SSO 핸드셰이크 완료(.UWINAuthCookie) 대기 — 없으면 GUWIN 진입이 빈 페이지로 튕긴다 */
async function waitLegacyAuth(context, page, ms = 30000) {
  for (let t = 0; t < ms; t += 500) {
    if ((await context.cookies(BASE)).some((c) => c.name === '.UWINAuthCookie')) return true;
    await page.waitForTimeout(500);
  }
  return false;
}

async function openMain(env, deptCode) {
  const { context, onLog = noop } = env;
  const page = await context.newPage();
  await page.setViewportSize({ width: 1900, height: 1000 });
  await ensureLogin(page, { onLog });
  if (deptCode) await switchIdentity(page, deptCode, { onLog, optional: true });
  if (!(await waitLegacyAuth(context, page))) onLog('레거시 인증 쿠키 미확인 — 진입 재시도로 진행');
  for (let attempt = 1; attempt <= 4; attempt++) {
    await page.goto(CCD005_URL, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(noop);
    try { await page.locator(SEL.marker).waitFor({ state: 'visible', timeout: 15000 }); break; } catch (e) {
      if (attempt === 4) throw new Error('예산전용신청(G) 화면 진입 실패 — 메뉴 권한 또는 세션을 확인하세요');
      onLog(`진입 튕김(${page.url().slice(0, 60)}) — 재시도 ${attempt}`);
      await page.waitForTimeout(2500);
    }
  }
  await page.waitForTimeout(1200);
  if (deptCode) {
    const cur = await page.evaluate(() => (typeof txtYesanSosogCd !== 'undefined' ? txtYesanSosogCd.GetValue() : null)).catch(() => null);
    if (cur && String(cur) !== String(deptCode)) throw new Error(`화면의 예산부서(${cur})가 요청 부서(${deptCode})와 다름 — 신분·부서코드를 확인하세요`);
  }
  return page;
}

/** DevExpress 콤보 선택 (드롭다운 버튼 → 목록 항목). clientName은 전역 객체 이름 */
async function pickCombo(frame, comboId, clientName, itemText) {
  const cur = () => frame.evaluate((n) => window[n].GetText(), clientName);
  if ((await cur()) === itemText) return;
  try { // 1) UI: 드롭다운 버튼 → 목록 항목
    await frame.click(`#${comboId}_B-1`, { timeout: 5000 });
    await frame.waitForTimeout(600);
    await frame.locator(`#${comboId}_DDD_L_LBT td`, { hasText: itemText }).first().click({ timeout: 5000 });
    await frame.waitForTimeout(2200);
  } catch { /* 목록이 안 펼쳐지는 경우가 있다 — 아래 클라이언트 API로 */ }
  if ((await cur()) !== itemText) { // 2) DevExpress 클라이언트 API (L3에서 검증된 경로 — 모달 hwamyeon_gb가 이 값으로 정해진다)
    await frame.evaluate(({ n, t }) => {
      const c = window[n];
      for (let i = 0; i < c.GetItemCount(); i++) if (c.GetItem(i).text === t) { c.SetSelectedIndex(i); c.RaiseValueChangedEvent?.(); }
    }, { n: clientName, t: itemText });
    await frame.waitForTimeout(2200);
  }
  if ((await cur()) !== itemText) throw new Error(`콤보 선택 실패: ${itemText} (현재 ${await cur()})`);
}

/** 그리드 로딩(로딩중 패널)이 끝날 때까지 대기 — 로딩 중에 읽으면 0행으로 보인다 (2026-09-21 삭제 실패 원인) */
async function waitGridLoaded(page, ms = 25000) {
  for (let t = 0; t < ms; t += 500) {
    const loading = await page.locator('text=로딩중').first().isVisible().catch(() => false);
    if (!loading) {
      const ready = await page.evaluate(() => {
        const g = window.gridView;
        return !!(g && typeof g.GetVisibleRowsOnPage === 'function');
      }).catch(() => false);
      if (ready) { await page.waitForTimeout(600); return true; }
    }
    await page.waitForTimeout(500);
  }
  return false;
}

async function selectKind(page, kind) {
  const k = KINDS[kind];
  await pickCombo(page, 'CP1_ddljeonyong_gb', 'ddljeonyong_gb', k.gb);
  if (k.gy) await pickCombo(page, 'CP1_ddljeonyonggyejeong_gb', 'ddljeonyonggyejeong_gb', k.gy);
  await page.click(SEL.retrieve);
  await page.waitForTimeout(2500);
  if (!(await waitGridLoaded(page))) throw new Error('목록 로딩이 끝나지 않음 — 다시 시도하세요');
}

const modalFrame = (page) => page.frames().find((f) => f.url().includes('CCD005_10'));
const popupFrame = (page, known) => page.frames().find((f) => !known.includes(f) && /BUDGPage/i.test(f.url()));
async function waitPopup(page, known, ms = 8000) {
  for (let t = 0; t < ms; t += 400) { const f = popupFrame(page, known); if (f) { await page.waitForTimeout(1200); return f; } await page.waitForTimeout(400); }
  return null;
}

const gridRows = (frame, gridName) => frame.evaluate((g) => {
  const grid = window[g]; if (!grid) return [];
  const cols = (grid.columns || []).map((c) => c.fieldName).filter(Boolean);
  const top = grid.GetTopVisibleIndex?.() ?? 0; const n = grid.GetVisibleRowsOnPage();
  const rows = [];
  for (let i = top; i < top + n; i++) { const r = { _i: i }; for (const c of cols) { try { r[c] = grid.batchEditApi.GetCellValue(i, c); } catch {} } rows.push(r); }
  return rows;
}, gridName);

/** DOM 알림창 메시지 (dxAlert/dxConfirm) */
async function findMsgs(page) {
  const res = [];
  for (const f of page.frames()) {
    res.push(...await f.evaluate(() => [...document.querySelectorAll('div, span, p, td, label')]
      .filter((e) => (e.offsetWidth || e.offsetHeight) && e.children.length === 0 && (e.innerText || '').length < 200
        && /하시겠습니까|되었습니다|습니다|오류|실패|불가|주십시오/.test(e.innerText || ''))
      .map((e) => e.innerText.trim())).catch(() => []));
  }
  return [...new Set(res)].filter((m) => !/해당자료가 없습니다|동시에 입력|반드시 0/.test(m));
}
async function clickDialogBtn(page, label) {
  for (const f of page.frames()) {
    const loc = f.getByText(label, { exact: true });
    const n = await loc.count().catch(() => 0);
    for (let i = n - 1; i >= 0; i--) if (await loc.nth(i).isVisible().catch(() => false)) { await loc.nth(i).click({ timeout: 5000 }); return true; }
  }
  return false;
}
const FORBIDDEN_MSG = /승인|결재/;

/** [저장]/[삭제] 클릭 → "…하시겠습니까?" [예] → 결과 알림 [확인]. 결과 메시지를 돌려준다 */
async function commit(page, frame, selector, verb, onLog) {
  await frame.click(selector);
  await page.waitForTimeout(2000);
  let msgs = await findMsgs(page);
  if (msgs.some((m) => FORBIDDEN_MSG.test(m))) throw new Error(`승인·결재 관련 창 감지 — 중단: ${msgs.join(' | ')}`);
  if (!msgs.some((m) => new RegExp(`${verb}\\s*하시겠습니까`).test(m))) throw new Error(`${verb} 확인창이 아님 — 중단: ${msgs.join(' | ') || '(알림 없음)'}`);
  if (!(await clickDialogBtn(page, '예'))) throw new Error('[예] 버튼을 찾지 못함');
  for (let i = 0; i < 10; i++) {
    await page.waitForTimeout(2000);
    msgs = (await findMsgs(page)).filter((m) => !/하시겠습니까/.test(m));
    if (!msgs.length) continue;
    if (msgs.some((m) => FORBIDDEN_MSG.test(m))) throw new Error(`승인·결재 관련 창 감지 — 중단: ${msgs.join(' | ')}`);
    await clickDialogBtn(page, '확인').catch(noop);
    await page.waitForTimeout(2200);
    onLog(`${verb} 결과: ${msgs.join(' | ')}`);
    if (!msgs.some((m) => /정상 처리/.test(m))) throw new Error(`${verb} 실패: ${msgs.join(' | ')}`);
    return msgs;
  }
  throw new Error(`${verb} 결과 알림이 뜨지 않음 — UWIN 화면에서 직접 확인하세요`);
}

/** 전출/적요 탭의 부서 예산 목록에서 계획한 행 하나를 찾는다 (같은 세목이 예산구분별로 중복되므로 전부 대조) */
function findBudgetRow(rows, side) {
  const hit = rows.filter((r) => String(r.gwamog_cd) === String(side.gwamog) && String(r.semog_cd) === String(side.semog)
    && String(r.yesan_gb_nm) === String(side.yesanGb).replace(/예산$/, '')
    && (!side.danwi || String(r.danwei_saeob_cd) === String(side.danwi))
    && (!side.saeob || String(r.saeob_cd) === String(side.saeob)));
  if (hit.length === 1) return hit[0];
  const cand = rows.filter((r) => String(r.gwamog_cd) === String(side.gwamog) && String(r.semog_cd) === String(side.semog))
    .map((r) => `${r.yesan_gb_nm}/${r.danwei_saeob_cd}/${r.saeob_cd} ${r.amt_won}`).join(', ');
  throw new Error(hit.length ? `전출 예산행이 ${hit.length}건 — danwi·saeob로 좁히세요 (${cand})` : `전출 예산행 ${side.gwamog}-${side.semog}(${side.yesanGb}) 없음 — 후보: ${cand || '없음'}`);
}

/** 새 행 추가 → 적요·산출근거 입력 → 돋보기로 산출근거적요 선택 → 화면 계산 금액 검증 */
async function addLine(page, frame, grid, addSel, btnArg, line) {
  const known = await frame.evaluate((g) => window[g].batchEditApi.GetInsertedRowIndices(), grid);
  await frame.click(addSel);
  let ri = null;
  for (let t = 0; t < 8000 && ri == null; t += 500) { // 빈 전입 그리드의 첫 [추가]는 서버 포스트백
    await page.waitForTimeout(500);
    frame = modalFrame(page) || frame;
    ri = (await frame.evaluate((g) => window[g]?.batchEditApi.GetInsertedRowIndices() || [], grid).catch(() => [])).find((i) => !known.includes(i)) ?? null;
  }
  if (ri == null) throw new Error('새 행이 만들어지지 않음');
  const cols = await frame.evaluate((g) => window[g].columns.map((c, i) => ({ i, f: c.fieldName })), grid);
  for (const [field, text] of [['jeogyo', line.jeogyo], ['sanchulgeungeo', String(line.calc)]]) {
    await frame.evaluate(({ g, ri, ci }) => window[g].batchEditApi.StartEdit(ri, ci), { g: grid, ri, ci: cols.find((c) => c.f === field).i });
    await page.waitForTimeout(400);
    await page.keyboard.type(text, { delay: 50 });
    await page.keyboard.press('Tab');
    await page.waitForTimeout(700);
  }
  await frame.evaluate((g) => window[g].batchEditApi.EndEdit(), grid);
  await page.waitForTimeout(500);
  const btnId = await frame.evaluate(({ g, ri, a }) => [...window[g].GetRow(ri).querySelectorAll('[id*=DXCBtn][data-args]')]
    .find((e) => e.getAttribute('data-args').includes(a))?.id, { g: grid, ri, a: btnArg });
  if (!btnId) throw new Error('산출근거 조회(돋보기) 버튼을 찾지 못함');
  const before = page.frames();
  await frame.click('#' + btnId);
  const sf = await waitPopup(page, before);
  if (!sf) throw new Error('산출근거 조회 팝업이 열리지 않음');
  await sf.getByText('신규', { exact: true }).first().waitFor({ state: 'visible', timeout: 12000 }).catch(noop); // 목록 로드 대기 (000 신규는 항상 있다)
  const opt = sf.getByText(line.target, { exact: true });
  const n = await opt.count();
  if (n !== 1) {
    const list = await sf.evaluate(() => [...document.querySelectorAll('tr.dxgvDataRow')].map((r) => r.innerText.replace(/\s+/g, ' ').trim())).catch(() => []);
    throw new Error(n ? `산출근거적요 "${line.target}"가 ${n}건 — 구분할 수 없음` : `산출근거적요 "${line.target}" 없음 — 가능: ${list.join(' / ')}`);
  }
  await opt.first().click();
  await page.waitForTimeout(2200);
  const v = await frame.evaluate(({ g, ri }) => { const o = {}; for (const f of ['jeogyo', 'sanchulgeungeo', 'amt_won', 'sanchuljeogyo', 'sanchulgeungeo_no']) o[f] = window[g].batchEditApi.GetCellValue(ri, f); return o; }, { g: grid, ri });
  if (!v.sanchuljeogyo && !v.sanchulgeungeo_no) throw new Error('산출근거적요가 선택되지 않음 — 저장 전 중단');
  if (Number(v.amt_won) !== line.amount) throw new Error(`화면 계산 금액 ${v.amt_won} ≠ 계획 ${line.amount} — 저장 전 중단`);
  return { frame, row: v };
}

const num = (s) => Number(String(s ?? '0').replace(/,/g, ''));

/** 산출근거 조회 팝업의 목록: [{no:"002", name:"[OO] 사무용품", amount}] — 000 신규 포함. 보이는 셀만 읽는다 */
async function readSanchulList(sf) {
  await sf.getByText('신규', { exact: true }).first().waitFor({ state: 'visible', timeout: 12000 }).catch(noop);
  return sf.evaluate(() => [...document.querySelectorAll('tr[id*="DXDataRow"]')]
    .map((r) => [...r.cells].filter((c) => c.offsetWidth).map((c) => c.innerText.replace(/\s+/g, ' ').trim()))
    .filter((c) => c.length >= 2 && /^\d{3}$/.test(c[0]))
    .map((c) => ({ no: c[0], name: c[1], amount: Number((c[2] || '0').replace(/,/g, '')) || 0 })));
}

// ── 조회: 부서 예산 목록 (+ 특정 세목의 산출근거적요) ─────────
/**
 * @param opts {deptCode?, account?: "4223-01", yesanGb?: "배정"}  account를 주면 그 행의 산출근거(적요) 목록까지.
 * 읽기 전용 — 모달에서 새 행을 만들기는 하지만 저장하지 않고 닫는다.
 */
export async function listBudgetLines(env, opts = {}) {
  const onLog = env.onLog || noop;
  let page = null;
  try {
    page = await openMain(env, opts.deptCode);
    await selectKind(page, '적요전용');
    await page.click(SEL.add); await page.waitForTimeout(4000);
    let pop = modalFrame(page); if (!pop) throw new Error('신청 모달이 열리지 않음');
    await pop.click(SEL.tabOut); await page.waitForTimeout(4500);
    const rows = await gridRows(pop, 'gridView2_1');
    const budget = rows.map((r) => ({
      account: `${r.gwamog_cd}-${r.semog_cd}`, gwamog: r.gwamog_cd, gwamogNm: r.gwamog_nm, semog: r.semog_cd, semogNm: r.semog_nm,
      yesanGb: r.yesan_gb_nm, hoegye: r.hoegye_gb_nm, danwi: r.danwei_saeob_cd, danwiNm: r.danwei_saeob_nm, saeob: r.saeob_cd,
      amount: r.amt_won, transferable: TRANSFERABLE.test(String(r.yesan_gb_nm)),
    }));
    const out = { dept: await page.evaluate(() => `${txtYesanSosogCd.GetValue()} ${txtYesanSosogNm.GetValue()}`).catch(() => null), budget };
    if (opts.account) {
      const [gwamog, semog] = String(opts.account).split('-');
      const row = findBudgetRow(rows, { gwamog, semog, yesanGb: opts.yesanGb || '배정', danwi: opts.danwi });
      onLog(`세목 선택 ${opts.account}`);
      await pop.click(`#CP1_jeonchulPage_gridView2_1_cell${row._i}_11_txt_${row._i}`); await page.waitForTimeout(4500);
      await pop.click(SEL.outAdd); await page.waitForTimeout(1500);
      const ri = (await pop.evaluate(() => gridView2_3.batchEditApi.GetInsertedRowIndices()))[0];
      const btnId = await pop.evaluate((ri) => [...gridView2_3.GetRow(ri).querySelectorAll('[id*=DXCBtn][data-args]')].find((e) => e.getAttribute('data-args').includes('btnSanchulJeogyo'))?.id, ri);
      const before = page.frames();
      await pop.click('#' + btnId);
      const sf = await waitPopup(page, before);
      if (!sf) throw new Error('산출근거 조회 팝업이 열리지 않음');
      out.account = { account: opts.account, yesanGb: row.yesan_gb_nm, amount: row.amt_won,
        // 산출근거 조회 팝업의 그리드(전역 DevExpress 객체)에서 번호·적요·현재 금액을 읽는다
        jeogyo: await readSanchulList(sf) };
    }
    return out; // 저장 없이 페이지를 닫는다 — 서버 기록 없음
  } catch (error) {
    error.screenshot = await saveFailureShot(page, 'jeonyong-lines');
    throw error;
  } finally {
    await page?.close().catch(noop);
  }
}

// ── 조회: 신청 목록 ──────────────────────────────────────────
export async function listJeonyong(env, kind, deptCode) {
  let page = null;
  try {
    page = await openMain(env, deptCode);
    await selectKind(page, kind);
    const rows = await gridRows(page, 'gridView');
    return rows.map((r) => ({ no: r.jeonyong_no, account: `${r.gwamog_cd}-${r.semog_cd}`, semogNm: r.semog_nm, yesanGb: r.yesan_gb_nm, amountAfter: r.tt_amt_won, state: r.seungin_gb_nm || '미요청' }));
  } catch (error) {
    error.screenshot = await saveFailureShot(page, 'jeonyong-list');
    throw error;
  } finally {
    await page?.close().catch(noop);
  }
}

// ── 삭제 (미요청 상태만) ─────────────────────────────────────
async function deleteOnPage(page, kind, no, onLog) {
  await selectKind(page, kind);
  const rows = await gridRows(page, 'gridView');
  const t = rows.find((r) => r.jeonyong_no === no);
  if (!t) throw new Error(`${kind} 목록에 신청번호 ${no} 없음`);
  if (t.seungin_gb_nm || t.seungin_gb) throw new Error(`${no}의 신청상태가 "${t.seungin_gb_nm}" — 승인요청 전(미요청) 건만 삭제합니다`);
  await page.locator(`#CP1_gridView_DXDataRow${t._i} span.dxICheckBox`).first().click();
  await page.waitForTimeout(900);
  const checked = [...new Set((await gridRows(page, 'gridView')).filter((r) => r.chk_yn === 'Y' || r.chk_yn === true).map((r) => r.jeonyong_no))];
  if (checked.length !== 1 || checked[0] !== no) throw new Error(`체크된 건이 대상 1건이 아님(${checked.join(',') || '없음'}) — 중단`);
  const msgs = await commit(page, page, SEL.del, '삭제', onLog);
  await selectKind(page, kind);
  if ((await gridRows(page, 'gridView')).some((r) => r.jeonyong_no === no)) throw new Error(`삭제 후에도 ${no}가 목록에 있음 — UWIN에서 직접 확인하세요`);
  return msgs;
}

export async function deleteJeonyong(env, no, kind, deptCode) {
  const onLog = env.onLog || noop;
  if (!KINDS[kind]) throw new Error(`--kind는 ${Object.keys(KINDS).join('·')} 중 하나`);
  let page = null;
  try {
    page = await openMain(env, deptCode);
    const msgs = await deleteOnPage(page, kind, String(no), onLog);
    return { deleted: String(no), kind, message: msgs.join(' | ') };
  } catch (error) {
    error.screenshot = await saveFailureShot(page, 'jeonyong-delete');
    throw error;
  } finally {
    await page?.close().catch(noop);
  }
}

// ── 저장 ─────────────────────────────────────────────────────
/**
 * @param opts {dryRun?: boolean}  dryRun이면 첫 [저장] 직전(적요전용=전체 입력, 그 외=전출 입력)에서 멈추고 아무것도 쓰지 않는다.
 * @returns {{kind, jeonyongNo, items, state}}
 */
export async function saveJeonyong(env, plan, opts = {}) {
  const onLog = env.onLog || noop;
  validatePlan(plan);
  const kind = plan.kind; const K = KINDS[kind];
  let page = null; let savedNo = null;
  try {
    page = await openMain(env, plan.deptCode);
    await selectKind(page, kind);
    const beforeNos = new Set((await gridRows(page, 'gridView')).map((r) => r.jeonyong_no));
    await page.click(SEL.add); await page.waitForTimeout(4000);
    let pop = modalFrame(page); if (!pop) throw new Error('신청 모달이 열리지 않음');
    if (!pop.url().includes(`hwamyeon_gb=${K.hw}`)) throw new Error(`${kind} 모달이 아님 — 중단`);

    // ── 전출 (적요전용은 이 탭에서 ± 모두). 전출 세목이 여러 개면 신청 탭의 [전출 예산 추가]를 세목마다 다시 눌러
    //    같은 신청번호에 이어 붙인다 (2026-12-07 — 항목전용 0024처럼 한 신청에 세목 여럿) ──
    const froms = fromsOf(plan);
    let items = [];
    for (const [fi, from] of froms.entries()) {
      await pop.click(SEL.tabOut); await page.waitForTimeout(4500);
      pop = modalFrame(page) || pop;
      const row = findBudgetRow(await gridRows(pop, 'gridView2_1'), from);
      onLog(`전출${froms.length > 1 ? ` ${fi + 1}/${froms.length}` : ''} 세목 ${from.gwamog}-${from.semog} ${row.semog_nm} (${row.yesan_gb_nm}, 현재 ${num(row.amt_won).toLocaleString()}원)`);
      await pop.click(`#CP1_jeonchulPage_gridView2_1_cell${row._i}_11_txt_${row._i}`); await page.waitForTimeout(4500);
      for (const line of from.lines) {
        const r = await addLine(page, pop, 'gridView2_3', SEL.outAdd, 'btnSanchulJeogyo', line); pop = r.frame;
        onLog(`  ${line.amount > 0 ? '+' : ''}${line.amount.toLocaleString()} ${line.jeogyo} → ${r.row.sanchuljeogyo}`);
      }
      const totals = await pop.evaluate(() => ({ before: txtamt_before.GetValue(), chul: txtamt_chul.GetValue(), after: txtamt_after.GetValue() }));
      const expectChul = -from.lines.reduce((n, l) => n + l.amount, 0);
      if (num(totals.chul) !== expectChul) throw new Error(`화면 전출금액 ${totals.chul} ≠ 계획 ${expectChul} — 저장 전 중단`);
      if (num(totals.after) < 0) throw new Error(`전용 후 금액이 음수(${totals.after}) — 저장 전 중단`);
      if (opts.dryRun) {
        const shot = await saveFailureShot(page, 'jeonyong-dryrun');
        return {
          kind, dryRun: true, totals, screenshot: shot,
          note: kind === '적요전용' ? '저장 직전까지 입력 확인 — 저장하지 않음'
            : `전출${froms.length > 1 ? ` 첫 세목(${from.gwamog}-${from.semog})` : ''} 입력까지 확인 — ${froms.length > 1 ? '다음 전출·' : ''}전입은 앞 전출 저장 후에만 열리므로 드라이런 범위 밖`,
        };
      }
      await commit(page, pop, SEL.outSave, '저장', onLog);

      // 신청 탭으로 (저장 후 자동 복귀 — 아니면 [목록])
      pop = modalFrame(page);
      if (!(await pop.locator(SEL.tabOut).isVisible().catch(() => false))) { await pop.click(SEL.list).catch(noop); await page.waitForTimeout(3500); pop = modalFrame(page); }
      items = await gridRows(pop, 'gridView1');
      const no = items.find((r) => r.jeonyong_no)?.jeonyong_no || null;
      if (fi === 0) {
        savedNo = no;
        if (!savedNo) throw new Error('저장 후 신청번호를 확인하지 못함 — UWIN에서 직접 확인하세요');
        onLog(`신청번호 ${savedNo} (전출 저장)`);
      } else {
        if (no !== savedNo) throw new Error(`둘째 전출이 다른 신청번호(${no || '없음'})로 저장됨 — 중단 (원래 ${savedNo})`);
        onLog(`신청번호 ${savedNo}에 전출 ${fi + 1}번째 세목 추가`);
      }
      const outRows = items.filter((r) => r.ibchul_gb === 'H08002'); // H08002 전출 · H08001 전입
      const missing = kind === '적요전용' ? [] : froms.slice(0, fi + 1).filter((f) => !outRows.some((r) => String(r.gwamog_cd) === String(f.gwamog) && String(r.semog_cd) === String(f.semog)));
      if (missing.length) throw new Error(`신청 항목에 전출 세목이 없음: ${missing.map((f) => `${f.gwamog}-${f.semog}`).join(', ')} — 중단`);
    }

    // ── 전입 ──
    if (kind !== '적요전용') {
      await pop.click(SEL.tabIn); await page.waitForTimeout(4500);
      pop = modalFrame(page);
      const warn = (await findMsgs(page)).filter((m) => /전출 예산 추가 후/.test(m));
      if (warn.length) throw new Error(warn.join(' | '));
      await setTarget(page, pop, plan, onLog);
      for (const line of plan.to.lines) {
        const r = await addLine(page, pop, 'gridView3_1', SEL.inAdd, 'btnSanchulGeungeo', line); pop = r.frame;
        onLog(`  +${line.amount.toLocaleString()} ${line.jeogyo} → ${r.row.sanchuljeogyo || r.row.sanchulgeungeo_no}`);
      }
      await commit(page, pop, SEL.inSave, '저장', onLog);
      pop = modalFrame(page);
      if (pop && !(await pop.locator(SEL.tabOut).isVisible().catch(() => false))) { await pop.click(SEL.list).catch(noop); await page.waitForTimeout(3500); pop = modalFrame(page); }
      items = pop ? await gridRows(pop, 'gridView1') : items;
      const inSum = items.filter((r) => r.ibchul_gb === 'H08001').reduce((n, r) => n + num(r.ibchul_amt_won), 0);
      const outSum = items.filter((r) => r.ibchul_gb === 'H08002').reduce((n, r) => n + num(r.ibchul_amt_won), 0);
      if (inSum !== outSum) throw new Error(`저장 후 전입 합계(${inSum}) ≠ 전출 합계(${outSum})`);
    }
    if (beforeNos.has(savedNo)) onLog(`주의: 신청번호 ${savedNo}는 저장 전 목록에도 있던 번호`);
    return {
      kind, jeonyongNo: savedNo, state: '미요청(승인요청 전)',
      items: items.map((r) => ({ gb: r.ibchul_gb_nm, account: `${r.gwamog_cd}-${r.semog_cd}`, semogNm: r.semog_nm, amount: num(r.ibchul_amt_won) })),
      reason: plan.reason || undefined,
    };
  } catch (error) {
    error.screenshot = await saveFailureShot(page, 'jeonyong-save');
    error.message = String(error.message).split(/\r?\n/)[0]; // Playwright 호출 로그는 버린다
    // 전출만 저장된 반쪽 신청은 쓸모가 없다 — 방금 만든 건만 되돌린다
    if (savedNo && page) {
      try {
        await page.goto(CCD005_URL, { waitUntil: 'domcontentloaded' });
        await page.locator(SEL.marker).waitFor({ state: 'visible', timeout: 20000 });
        await deleteOnPage(page, kind, savedNo, onLog);
        error.message += ` (전출만 저장됐던 신청 ${savedNo}은 자동 삭제함)`;
      } catch (e2) {
        error.message += ` ⚠ 전출만 저장된 신청 ${savedNo}이 남아 있음 — 삭제 필요: ${e2.message.split('\n')[0]}`;
      }
    }
    throw error;
  } finally {
    await page?.close().catch(noop);
  }
}

/** 전입 탭의 대상 예산 지정. 세목전용은 계정과목·단위사업·예산구분이 전출 값으로 잠겨 세목만 고른다 */
async function setTarget(page, pop, plan, onLog) {
  const to = plan.to;
  const state = () => pop.evaluate(() => ({
    gwamog: txtGyejeongGwamogCd3.GetText(), gwamogEnabled: txtGyejeongGwamogCd3.GetEnabled?.() !== false,
    semog: txtSemogCd3.GetText(), semogNm: txtSemogNm3.GetText(), danwi: txtDanwiSaeobCd3.GetText(),
    yesanGb: ddlYesanGb3.GetText(), yesanGbEnabled: ddlYesanGb3.GetEnabled?.() !== false,
    hoegye: ddlhoegyeGb3.GetText(), hoegyeEnabled: ddlhoegyeGb3.GetEnabled?.() !== false, saeob: txtSaeobCd3.GetText(),
  }));
  let s = await state();
  const yesanGb = (to.yesanGb || fromsOf(plan)[0].yesanGb).replace(/예산$/, '') + '예산';
  if (to.hoegye && s.hoegye !== to.hoegye && s.hoegyeEnabled) await pickCombo(pop, 'CP1_jeonibPage_ddlhoegyeGb3', 'ddlhoegyeGb3', to.hoegye);
  if (s.yesanGb !== yesanGb && s.yesanGbEnabled) await pickCombo(pop, 'CP1_jeonibPage_ddlYesanGb3', 'ddlYesanGb3', yesanGb);

  if (s.gwamog !== String(to.gwamog) || s.semog !== String(to.semog)) {
    const before = page.frames(); let sf = null;
    if (s.gwamogEnabled) { // 코드 입력 + Tab → 예산계정과목조회 팝업이 자동으로 열린다
      await pop.click('#CP1_jeonibPage_txtGyejeongGwamogCd3_I');
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A'); await page.keyboard.type(String(to.gwamog), { delay: 50 }); await page.keyboard.press('Tab');
      sf = await waitPopup(page, before, 5000);
    }
    if (!sf) { await pop.locator('[id^=CP1_jeonibPage_btnGyejeongGwamogSearch3]:visible').first().click(); sf = await waitPopup(page, before); }
    if (!sf) throw new Error('예산계정과목조회 팝업이 열리지 않음');
    // 우측 세목 목록에서 세목코드가 일치하는 행의 세목명을 클릭
    const rowLoc = sf.locator('tr.dxgvDataRow').filter({ has: sf.locator('td', { hasText: new RegExp(`^\\s*${to.semog}\\s*$`) }) });
    await rowLoc.first().waitFor({ state: 'attached', timeout: 12000 }).catch(noop); // 세목 목록은 비동기로 채워진다
    if (!(await rowLoc.count())) {
      const avail = await sf.evaluate(() => [...document.querySelectorAll('tr.dxgvDataRow')].map((r) => r.innerText.replace(/\s+/g, ' ').trim()).filter((t) => /^\S{2}\s/.test(t)));
      throw new Error(`계정 ${to.gwamog}에 세목 ${to.semog} 없음 — 가능: ${avail.join(' / ')}`);
    }
    await rowLoc.first().locator('td:not(.hideColumn)').last().click(); // 세목명 셀 (뒤쪽은 숨김 열)
    await page.waitForTimeout(2200);
  }
  s = await state();
  if (to.danwi && s.danwi !== String(to.danwi)) {
    const before = page.frames();
    await pop.locator('#CP1_jeonibPage_btnDanwiSaeobSearch3:visible').click();
    const sf = await waitPopup(page, before); if (!sf) throw new Error('단위사업조회 팝업이 열리지 않음');
    await sf.getByText(String(to.danwi), { exact: true }).first().click(); // 단위사업 팝업은 코드가 링크
    await page.waitForTimeout(2200);
  }
  s = await state();
  const bad = [];
  if (s.gwamog !== String(to.gwamog)) bad.push(`계정과목 ${s.gwamog}≠${to.gwamog}`);
  if (s.semog !== String(to.semog)) bad.push(`세목 ${s.semog}≠${to.semog}`);
  if (to.danwi && s.danwi !== String(to.danwi)) bad.push(`단위사업 ${s.danwi}≠${to.danwi}`);
  if (s.yesanGb !== yesanGb) bad.push(`예산구분 ${s.yesanGb}≠${yesanGb}`);
  if (to.saeob && s.saeob !== String(to.saeob)) bad.push(`사업코드 ${s.saeob}≠${to.saeob} (사업코드 변경은 미지원 — UWIN에서 직접)`);
  if (bad.length) throw new Error(`전입 대상이 계획과 다름 — 저장 전 중단: ${bad.join(', ')}`);
  onLog(`전입 세목 ${s.gwamog}-${s.semog} ${s.semogNm} (${s.yesanGb}, 단위사업 ${s.danwi})`);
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
export const runSave = (jsonPath, { onLog = noop, dryRun = false } = {}) => { const plan = loadPlan(jsonPath); return run('jeonyong-save', (env) => saveJeonyong({ ...env, onLog }, plan, { dryRun })); };
export const runDelete = (no, kind, deptCode, { onLog = noop } = {}) => run('jeonyong-delete', (env) => deleteJeonyong({ ...env, onLog }, no, kind, deptCode));
export const runLines = (opts, { onLog = noop } = {}) => run('jeonyong-lines', (env) => listBudgetLines({ ...env, onLog }, opts));
export const runList = (kind, deptCode, { onLog = noop } = {}) => run('jeonyong-list', async (env) => ({ kind, requests: await listJeonyong({ ...env, onLog }, kind, deptCode) }));
