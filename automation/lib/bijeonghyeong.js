// ─────────────────────────────────────────────────────────────
//  비정형 품의 드라이버 (비정형품의서(지출)/비정형품의서(환불))
//  2단계 구조: 헤더 저장 → 품의번호 발급 → 행추가(예산) 팝업으로
//  지출결의서 라인 추가. 폼: CDB29U_01, 라인 팝업: CDB29U_02.
//
//  ADR-0006: 저장(작성 상태)까지만. 전자결재 화면·버튼에는 접근하지 않는다.
// ─────────────────────────────────────────────────────────────
import fs from 'node:fs';
import {
  launch, ensureLogin, switchIdentity, getCurrentIdentity, IDENTITIES, emitResult, failExit, saveFailureShot,
} from './uwin.js';
import { LIST_URL, countExactRows } from './jeonghyeong.js';
import { loadConfig } from './config.js';

const FORM_GB = { '비정형품의서(지출)': 'H79000', '비정형품의서(환불)': 'H79001' };
function receiveDeptFor(plan) {
  return plan.receiveDept || loadConfig().receiveDept[plan.deptCode] || null;
}

// 라인 지출항목(CP1_ddlHangmogGb) 16종 [정찰 확정]
export const HANGMOG_GB = {
  간담회비: 'H79101', 회의비: 'H79102', 소모품비: 'H79103', 다과비: 'H79104',
  '인쇄(복사,제본 등)': 'H79105', 인쇄: 'H79105', 기념품비: 'H79106',
  '강사료(초과/외래)': 'H79201', 강사료: 'H79201', '특강료(외부)': 'H79202', 특강료: 'H79202',
  학생아르바이트비: 'H79203', 근로장학금: 'H79204', '특별수당(내부)': 'H79205', 특별수당: 'H79205',
  학생간담회경비: 'H79207', 상품권: 'H79208', 장학금: 'H79209', 수기입력: 'H79999',
};

function formUrl(gwanliNo, id) {
  return `https://uwin.ulsan.ac.kr/GEFF/ACNT/B/CDB29U_01.aspx?gwisog_gb=N82001&gwanli_no=${gwanliNo}`
    + `&cheo_cd=${id.cheoCd}&bu_cd=${id.buCd}&sosog_cd=${id.sosogCd}`;
}

async function openList(page) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    await page.goto(LIST_URL, { waitUntil: 'domcontentloaded' });
    try {
      await page.locator('#CP1_btnNew').waitFor({ state: 'visible', timeout: 15000 });
      return;
    } catch (e) {
      if (attempt === 3) throw e;
    }
  }
}

// ── plan 검증 ────────────────────────────────────────────────
export function loadPlan(jsonPath) {
  return validatePlan(JSON.parse(fs.readFileSync(jsonPath, 'utf8')));
}

export function validatePlan(plan) {
  const type = plan.type === '비정형' ? '비정형품의서(지출)' : plan.type;
  if (!FORM_GB[type]) throw new Error(`비정형 분류가 아님: ${plan.type} — 가능: ${Object.keys(FORM_GB).join(', ')}`);
  const missing = ['deptCode', 'title', 'content', 'lines'].filter((k) => !plan[k]);
  if (missing.length) throw new Error(`plan.json 필수값 누락: ${missing.join(', ')}`);
  if (!Array.isArray(plan.lines) || !plan.lines.length) throw new Error('lines는 1건 이상의 배열이어야 함');
  plan.lines.forEach((ln, i) => {
    const lm = ['budgetRow', 'jeogyo', 'hangmogGb', 'calc', 'amount'].filter((k) => !ln[k]);
    if (lm.length) throw new Error(`lines[${i}] 누락: ${lm.join(', ')}`);
    if (!Number.isInteger(ln.amount) || ln.amount <= 0) throw new Error(`lines[${i}].amount는 양의 정수`);
    const code = HANGMOG_GB[ln.hangmogGb] || (/^H79\d{3}$/.test(ln.hangmogGb) ? ln.hangmogGb : null);
    if (!code) throw new Error(`lines[${i}].hangmogGb 미지원: ${ln.hangmogGb} — 가능: ${Object.keys(HANGMOG_GB).join(', ')}`);
    ln.hangmogCode = code;
    ln.raw = ln.budgetRow.raw || ln.budgetRow;
    const rawMissing = ['예산부서', '계정과목코드', '예산구분', '산출근거코드', '예산요구번호'].filter((k) => !ln.raw[k]);
    if (rawMissing.length) throw new Error(`lines[${i}].budgetRow.raw 누락: ${rawMissing.join(', ')}`);
  });
  return { ...plan, type };
}

// ── 헤더 저장 ────────────────────────────────────────────────
async function saveHeader(context, page, plan, dialogs, onLog) {
  const [form] = await Promise.all([
    context.waitForEvent('page', { timeout: 15000 }),
    page.click('#CP1_btnNew'),
  ]);
  await form.waitForLoadState('domcontentloaded');
  await form.locator('#CP1_txtJemog').waitFor({ state: 'visible', timeout: 15000 });

  const gb = FORM_GB[plan.type];
  if ((await form.locator('#CP1_ddlFormGb').inputValue()) !== gb) {
    await form.selectOption('#CP1_ddlFormGb', gb);
    await form.waitForTimeout(1500);
    await form.locator('#CP1_txtJemog').waitFor({ state: 'visible', timeout: 15000 });
  }
  const balui = await form.evaluate(() => (document.getElementById('CP1_hdnSosogCd') || {}).value);
  if (balui !== String(plan.deptCode)) {
    throw new Error(`발의부서(${balui})가 plan.deptCode(${plan.deptCode})와 다름 — 신분 전환 확인 필요`);
  }

  await form.fill('#CP1_txtJemog', plan.title);
  await form.fill('#CP1_txtNaeyong', plan.content);

  for (let attempt = 1; attempt <= 2; attempt++) {
    const fromIdx = dialogs.length;
    onLog(`헤더 저장 시도 ${attempt}`);
    await form.click('#CP1_btnSave');
    const start = Date.now();
    while (Date.now() - start < 30000) {
      const gwanliNo = await form.evaluate(() => (document.getElementById('CP1_txtGwanliNo') || {}).value.trim()).catch(() => '');
      if (gwanliNo) return { form, gwanliNo };
      const msgs = dialogs.slice(fromIdx).map((d) => d.message);
      const err = msgs.find((m) => /오류|지정|입력|선택/.test(m) && !/저장하시겠|저장하였/.test(m));
      if (err) {
        const rd = receiveDeptFor(plan);
        if (attempt === 1 && /수신|교학/.test(err) && rd) {
          onLog(`저장 거부: "${err}" → 수신부서 ${rd} 지정 후 재시도`);
          const [pop] = await Promise.all([
            context.waitForEvent('page', { timeout: 15000 }),
            form.click('#CP1_AAA16U1_btnPopup'),
          ]);
          await pop.waitForLoadState('domcontentloaded');
          await pop.fill('#CP1_txtSearch', rd);
          await pop.click('#CP1_butSearch');
          await pop.waitForTimeout(1500);
          await Promise.all([
            pop.waitForEvent('close', { timeout: 15000 }),
            pop.locator(`tr:has-text("${rd}") a`).first().click(),
          ]);
          break; // 바깥 for로 재시도
        }
        throw new Error(`헤더 저장 실패: ${err}`);
      }
      await form.waitForTimeout(400);
    }
  }
  throw new Error('헤더 저장 결과 대기 시간 초과');
}

// ── 라인 추가 (팝업 1회 열고 라인마다 재사용 없이 순차) ──────
async function addLine(context, form, ln, i, dialogs, onLog) {
  onLog(`라인 ${i + 1} 추가: ${ln.jeogyo} (${ln.amount.toLocaleString()}원)`);
  const [pop] = await Promise.all([
    context.waitForEvent('page', { timeout: 15000 }),
    form.click('#CP1_btnNew'), // 헤더 저장 후 btnNew = 행추가(예산)
  ]);
  await pop.waitForLoadState('domcontentloaded');
  await pop.locator('#CP1_grdView').waitFor({ state: 'attached', timeout: 20000 });

  // 예산부서 전환
  const current = await pop.locator('#CP1_ddlYesanSosogCd').inputValue();
  if (current !== ln.raw.예산부서) {
    await Promise.all([
      pop.waitForLoadState('load', { timeout: 20000 }),
      pop.selectOption('#CP1_ddlYesanSosogCd', ln.raw.예산부서),
    ]);
    await pop.locator('#CP1_grdView').waitFor({ state: 'attached', timeout: 20000 });
  }

  // 예산행 앵커 클릭 (팝업 유지, 필드 반영)
  const rowIndex = await pop.evaluate((want) => {
    const t = document.querySelector('#CP1_grdView');
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    for (let r = 1; r < t.rows.length; r++) {
      const c = [...t.rows[r].cells].map((x) => norm(x.innerText));
      if (c.length < 18) continue;
      if (c[10] === want.예산부서 && c[13] === want.계정과목코드 && c[14] === want.예산구분
          && c[16] === want.산출근거코드 && c[17] === want.예산요구번호) return r;
    }
    return -1;
  }, ln.raw);
  if (rowIndex < 0) throw new Error(`lines[${i}] 예산행을 그리드에서 찾지 못함 — budget.js 재실행 필요`);
  await pop.locator('#CP1_grdView tr').nth(rowIndex).locator('a').first().click();
  await pop.waitForTimeout(1500);
  const sanchulNm = await pop.evaluate(() => (document.getElementById('CP1_txtSanchulGeungeoNm') || {}).value);
  if (!sanchulNm) throw new Error(`lines[${i}] 예산행 선택이 반영되지 않음`);

  await pop.fill('#CP1_txtJeogyo', ln.jeogyo);
  await pop.selectOption('#CP1_ddlHangmogGb', ln.hangmogCode);
  if (ln.gitaSayu) await pop.fill('#CP1_txtGitaSayu', String(ln.gitaSayu));
  const calc = String(ln.calc).replace(/×/g, '*').replace(/÷/g, '/');
  await pop.fill('#CP1_txtSanchulNaeyeog', calc);
  await pop.locator('#CP1_txtSanchulNaeyeog').blur();
  await pop.waitForTimeout(400);
  const amt = Number(await pop.evaluate(() => (document.getElementById('CP1_txtAmt') || {}).value.replace(/[^0-9-]/g, '')));
  if (amt !== ln.amount) throw new Error(`lines[${i}] 계산 금액(${amt}) ≠ amount(${ln.amount}) — calc: "${calc}"`);

  const fromIdx = dialogs.length;
  await pop.click('#CP1_btnSave');
  const start = Date.now();
  while (Date.now() - start < 20000) {
    const msgs = dialogs.slice(fromIdx).map((d) => d.message);
    if (msgs.some((m) => /저장하였습니다/.test(m))) break;
    const err = msgs.find((m) => /오류|실패/.test(m));
    if (err) throw new Error(`lines[${i}] 저장 실패: ${err}`);
    await pop.waitForTimeout(300);
  }
  await pop.close().catch(() => {});
}

// ── 저장 흐름 (핵심 플로우 — CLI와 MCP 서버가 공유) ──────────────
export async function saveBijeonghyeong(env, plan) {
  const { context, dialogs } = env;
  const onLog = env.onLog || (() => {});
  let page = null;
  let form = null;
  try {
    page = await context.newPage();
    await ensureLogin(page, { onLog });
    await switchIdentity(page, plan.deptCode, { onLog, optional: true });

    await openList(page);
    onLog(`[추가] → ${plan.type} 헤더`);
    const r = await saveHeader(context, page, plan, dialogs, onLog);
    form = r.form;
    const gwanliNo = r.gwanliNo;
    onLog(`헤더 저장 성공: ${gwanliNo}`);

    for (let i = 0; i < plan.lines.length; i++) {
      await addLine(context, form, plan.lines[i], i, dialogs, onLog);
      await form.reload({ waitUntil: 'domcontentloaded' });
      await form.waitForTimeout(1200);
    }

    // 합계 검증
    const total = Number(await form.evaluate(() => (document.getElementById('CP1_txtAmt') || {}).value.replace(/[^0-9-]/g, '')));
    const expected = plan.lines.reduce((s, ln) => s + ln.amount, 0);
    if (total !== expected) throw new Error(`지출예정금액 합계(${total}) ≠ 라인 합(${expected})`);

    return { type: plan.type, gwanliNo, lineCount: plan.lines.length, totalAmount: total };
  } catch (error) {
    error.screenshot = await saveFailureShot(form || page, 'bijeong-save');
    throw error;
  } finally {
    await form?.close().catch(() => {});
    await page?.close().catch(() => {});
  }
}

// ── 삭제 흐름 (라인 포함 완전 삭제: 폼 경로) ─────────────────
export async function deleteBijeonghyeong(env, gwanliNo, deptCode) {
  const { context, dialogs } = env;
  const onLog = env.onLog || (() => {});
  let page = null;
  let form = null;
  try {
    page = await context.newPage();
    await ensureLogin(page, { onLog });
    let identity;
    if (deptCode) ({ identity } = await switchIdentity(page, deptCode, { onLog, optional: true }));
    else identity = await getCurrentIdentity(page);
    await openList(page);

    form = await context.newPage();
    await form.goto(formUrl(gwanliNo, identity), { waitUntil: 'domcontentloaded' });
    await form.waitForTimeout(1500);
    const loaded = await form.evaluate(() => (document.getElementById('CP1_txtGwanliNo') || {}).value.trim());
    if (loaded !== gwanliNo) throw new Error(`품의 ${gwanliNo} 열기 실패 (로드된 번호: ${loaded || '없음'})`);

    // 라인 전체 행삭제 — 서버가 행삭제를 거부하면 무한 반복하지 않고 중단 (보안 3차 K12)
    let prevLines = Infinity;
    for (let i = 0; ; i++) {
      const n = await form.locator('input[id^="CP1_repList_chkSel_"]').count();
      if (n === 0) break;
      if (i >= 30 || n >= prevLines) throw new Error(`라인 행삭제가 진행되지 않음 (남은 라인 ${n}건) — 삭제 중단`);
      prevLines = n;
      onLog('라인 행삭제');
      await form.check('#CP1_repList_chkSel_0');
      await form.click('#CP1_btnRowDelete');
      await form.waitForTimeout(2500);
    }

    const fromIdx = dialogs.length;
    onLog('품의 삭제');
    await form.click('#CP1_btnDelete');
    await form.waitForTimeout(3000);

    await page.bringToFront();
    await page.click('#CP1_btnFrDt');
    await page.waitForLoadState('load', { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const remains = await countExactRows(page, gwanliNo);
    const messages = dialogs.slice(fromIdx).map((d) => d.message);
    if (remains > 0) throw new Error(`삭제 후에도 목록에 남아 있음 (메시지: ${messages.join(' | ')})`);

    return { deleted: gwanliNo, messages };
  } catch (error) {
    error.screenshot = await saveFailureShot(form || page, 'bijeong-delete');
    throw error;
  } finally {
    await form?.close().catch(() => {});
    await page?.close().catch(() => {});
  }
}

// ── CLI 래퍼 ─────────────────────────────────────────────────
export async function runSaveBijeonghyeong(jsonPath, { onLog = () => {} } = {}) {
  const t0 = Date.now();
  const plan = loadPlan(jsonPath);
  const { browser, context, dialogs } = await launch();
  try {
    const r = await saveBijeonghyeong({ context, dialogs, onLog }, plan);
    emitResult({ ok: true, ...r, ms: Date.now() - t0 });
    await browser.close();
    process.exit(0);
  } catch (error) {
    await failExit({ name: 'bijeong-save', error, dialogs });
  } finally {
    await browser.close().catch(() => {});
  }
}

export async function runDeleteBijeonghyeong(gwanliNo, deptCode, { onLog = () => {} } = {}) {
  const t0 = Date.now();
  const { browser, context, dialogs } = await launch();
  try {
    const r = await deleteBijeonghyeong({ context, dialogs, onLog }, gwanliNo, deptCode);
    emitResult({ ok: true, ...r, ms: Date.now() - t0 });
    await browser.close();
    process.exit(0);
  } catch (error) {
    await failExit({ name: 'bijeong-delete', error, dialogs });
  } finally {
    await browser.close().catch(() => {});
  }
}
