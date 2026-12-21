// ─────────────────────────────────────────────────────────────
//  정형 품의 6종 공용 드라이버 (소모품비·다과비·간담회비·회의비·인쇄·기념품비)
//  폼 구조는 균일: 기본정보 + 예산정보(원클릭예산) + 분류별 고유 필드
//  + 산출내역(validDigit→금액) + 저장. 차이는 FORM_TYPES 맵으로 흡수한다.
//
//  ADR-0001: 저장(작성 상태)까지만. 전자결재 관련 코드 금지.
// ─────────────────────────────────────────────────────────────
import fs from 'node:fs';
import {
  launch, ensureLogin, switchIdentity, IDENTITIES, emitResult, failExit, saveFailureShot,
} from './uwin.js';
import { loadConfig } from './config.js';

export const LIST_URL = 'https://uwin.ulsan.ac.kr/GEFF/ACNT/B/CDB29U.aspx?gubun=H&gwisog_gb=N82001&UWIN_CD=H&SYSTEM_CD=C&seq=1&pid=DBCDB29U&IS_ADMIN=1';

// 발의부서 → 수신부서(교학행정팀 등) 규칙: plan.receiveDept > config.receiveDept (부서별 이니셜라이즈)
function receiveDeptFor(plan) {
  return plan.receiveDept || loadConfig().receiveDept[plan.deptCode] || null;
}

// 분류별 폼 계약 [7차 정찰 확정: 2026-08-25]
// dateField: 간담회비·회의비만 txtSayongDt(지출일자), 나머지는 txtSayongFrDt(사용일)
export const FORM_TYPES = {
  소모품비: {
    formGb: 'H79103', urlRe: /CDB29U_13/, dateField: '#CP1_txtSayongFrDt',
    fields: { items: ['#CP1_txtMulpumNm', '구입물품'], vendor: ['#CP1_txtGeolaecheoNm', '구입처'] },
  },
  다과비: {
    formGb: 'H79104', urlRe: /CDB29U_14/, dateField: '#CP1_txtSayongFrDt',
    fields: { items: ['#CP1_txtMulpumNm', '구입물품'], vendor: ['#CP1_txtGeolaecheoNm', '구입처'] },
  },
  간담회비: {
    formGb: 'H79101', urlRe: /CDB29U_11/, dateField: '#CP1_txtSayongDt',
    fields: { attendees: ['#CP1_txtChamseogja', '참석자'], place: ['#CP1_txtJangso', '장소'] },
  },
  회의비: {
    formGb: 'H79102', urlRe: /CDB29U_12/, dateField: '#CP1_txtSayongDt',
    fields: { attendees: ['#CP1_txtChamseogja', '참석자'], place: ['#CP1_txtJangso', '장소'] },
  },
  인쇄: {
    formGb: 'H79105', urlRe: /CDB29U_15/, dateField: '#CP1_txtSayongFrDt',
    fields: { items: ['#CP1_txtMulpumNm', '제작명세'], vendor: ['#CP1_txtGeolaecheoNm', '업체명'] },
  },
  기념품비: {
    formGb: 'H79106', urlRe: /CDB29U_16/, dateField: '#CP1_txtSayongFrDt',
    fields: {
      items: ['#CP1_txtMulpumNm', '구입물품'], vendor: ['#CP1_txtGeolaecheoNm', '구입처'],
      recipients: ['#CP1_txtJigeubDaesang', '지급대상'],
    },
  },
};
// UWIN 드롭다운 표기 별칭
const TYPE_ALIASES = { '인쇄(복사,제본 등)': '인쇄' };

export function resolveType(name) {
  const key = TYPE_ALIASES[name] || name;
  if (!FORM_TYPES[key]) {
    throw new Error(`지원하지 않는 분류 "${name}" — 가능: ${Object.keys(FORM_TYPES).join(', ')}`);
  }
  return key;
}

// ── plan 검증 ────────────────────────────────────────────────
export function loadPlan(jsonPath) {
  return validatePlan(JSON.parse(fs.readFileSync(jsonPath, 'utf8')));
}

export function validatePlan(plan) {
  const type = resolveType(plan.type || '소모품비');
  const ft = FORM_TYPES[type];
  const required = ['deptCode', 'budgetRow', 'title', 'useDate', 'calc', 'amount', ...Object.keys(ft.fields)];
  const missing = required.filter((k) => plan[k] === undefined || plan[k] === null || plan[k] === '');
  if (missing.length) {
    const named = missing.map((k) => (ft.fields[k] ? `${k}(${ft.fields[k][1]})` : k));
    throw new Error(`plan.json 필수값 누락 [${type}]: ${named.join(', ')}`);
  }
  const raw = plan.budgetRow.raw || plan.budgetRow;
  const rawMissing = ['예산부서', '계정과목코드', '예산구분', '산출근거코드', '예산요구번호']
    .filter((k) => !raw[k]);
  if (rawMissing.length) throw new Error(`budgetRow.raw 누락(budget.js 출력 그대로 필요): ${rawMissing.join(', ')}`);
  if (!/^\d{4}\.\d{2}\.\d{2}$/.test(plan.useDate)) throw new Error(`useDate 형식은 yyyy.MM.dd — 받은 값: ${plan.useDate}`);
  if (!Number.isInteger(plan.amount) || plan.amount <= 0) throw new Error(`amount는 양의 정수 — 받은 값: ${plan.amount}`);
  return { ...plan, type, raw };
}

// ── 공통 진입 ────────────────────────────────────────────────
// 첫 진입이 WebForms SSO 핸드셰이크(sso/checkauth.aspx)에 걸려 멈출 수 있음 —
// 핸드셰이크가 서버 세션을 수립한 뒤라 재진입은 통과하므로 1회 재시도한다.
async function openList(page) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    await page.goto(LIST_URL, { waitUntil: 'domcontentloaded' });
    try {
      await page.locator('#CP1_btnNew').waitFor({ state: 'visible', timeout: 15000 });
      return;
    } catch (e) {
      if (attempt === 2) throw e;
    }
  }
}

async function openForm(context, page, ft) {
  const [form] = await Promise.all([
    context.waitForEvent('page', { timeout: 15000 }),
    page.click('#CP1_btnNew'),
  ]);
  await form.waitForLoadState('domcontentloaded');
  await form.locator('#CP1_ddlFormGb').waitFor({ state: 'visible', timeout: 15000 });
  await Promise.all([
    form.waitForURL(ft.urlRe, { timeout: 20000 }),
    form.selectOption('#CP1_ddlFormGb', ft.formGb),
  ]);
  await form.locator('#CP1_btnYesan').waitFor({ state: 'visible', timeout: 15000 });
  return form;
}

// ── 예산행 선택 (원클릭예산 팝업, 산출근거 셀 앵커 클릭) ─────
async function selectBudgetRow(context, form, raw, onLog) {
  const [pop] = await Promise.all([
    context.waitForEvent('page', { timeout: 15000 }),
    form.click('#CP1_btnYesan'),
  ]);
  await pop.waitForLoadState('domcontentloaded');
  await pop.locator('#CP1_grdView').waitFor({ state: 'attached', timeout: 20000 });

  const current = await pop.locator('#CP1_ddlYesanSosogCd').inputValue();
  if (current !== raw.예산부서) {
    onLog(`예산부서 전환: ${current} → ${raw.예산부서}`);
    await Promise.all([
      pop.waitForLoadState('load', { timeout: 20000 }),
      pop.selectOption('#CP1_ddlYesanSosogCd', raw.예산부서),
    ]);
    await pop.locator('#CP1_grdView').waitFor({ state: 'attached', timeout: 20000 });
  }

  const rowIndex = await pop.evaluate((want) => {
    const t = document.querySelector('#CP1_grdView');
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    for (let i = 1; i < t.rows.length; i++) {
      const c = [...t.rows[i].cells].map((x) => norm(x.innerText));
      if (c.length < 18) continue;
      if (c[10] === want.예산부서 && c[13] === want.계정과목코드 && c[14] === want.예산구분
          && c[16] === want.산출근거코드 && c[17] === want.예산요구번호
          && (!want.단위사업코드 || c[15] === want.단위사업코드)
          && (!want.사업코드 || c[11] === want.사업코드)
          && (!want.재원구분 || c[12] === want.재원구분)) return i;
    }
    return -1;
  }, raw);
  if (rowIndex < 0) throw new Error('원클릭예산 그리드에서 budgetRow와 일치하는 행을 찾지 못함 — budget.js를 다시 실행해 최신 행으로 시도하세요.');

  onLog(`예산행 선택 (그리드 ${rowIndex}행)`);
  await Promise.all([
    pop.waitForEvent('close', { timeout: 15000 }),
    pop.locator('#CP1_grdView tr').nth(rowIndex).locator('a').first().click(),
  ]);

  await form.waitForTimeout(1000);
  const applied = await form.evaluate(() => ({
    sanchulNo: document.getElementById('CP1_txtSanchulgeungeoNo').value.trim(),
    yoguNo: document.getElementById('CP1_hdnYesanyoguNo').value.trim(),
  }));
  if (applied.sanchulNo !== raw.산출근거코드 || applied.yoguNo !== raw.예산요구번호) {
    throw new Error(`예산행 선택이 폼에 반영되지 않음 (산출근거 ${applied.sanchulNo}, 요구번호 ${applied.yoguNo})`);
  }
}

// ── 저장 결과 대기 ───────────────────────────────────────────
async function waitSaveResult(form, dialogs, fromIdx, timeout = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const msgs = dialogs.slice(fromIdx).map((d) => d.message);
    const err = msgs.find((m) => /오류|실패|지정|입력|선택|확인/.test(m) && !/저장하시겠|저장하였/.test(m));
    const gwanliNo = await form.evaluate(() => {
      const e = document.getElementById('CP1_txtGwanliNo');
      return e ? e.value.trim() : '';
    }).catch(() => ''); // postback 중이면 잠시 후 재시도
    if (gwanliNo) return { gwanliNo, messages: msgs };
    if (err) return { gwanliNo: null, messages: msgs, error: err };
    await form.waitForTimeout(400);
  }
  return { gwanliNo: null, messages: dialogs.slice(fromIdx).map((d) => d.message), error: '저장 결과 대기 시간 초과' };
}

// ── 수신부서 지정 (AAA16U 팝업) ──────────────────────────────
async function setReceiveDept(context, form, deptCode, onLog) {
  onLog(`수신부서 지정: ${deptCode} (소속코드조회 팝업)`);
  const [pop] = await Promise.all([
    context.waitForEvent('page', { timeout: 15000 }),
    form.click('#CP1_AAA16U1_btnPopup'),
  ]);
  await pop.waitForLoadState('domcontentloaded');
  await pop.locator('#CP1_txtSearch').waitFor({ state: 'visible', timeout: 15000 });
  await pop.fill('#CP1_txtSearch', deptCode);
  await pop.click('#CP1_butSearch');
  await pop.waitForTimeout(1500);
  const link = pop.locator(`tr:has-text("${deptCode}") a`).first();
  await Promise.all([
    pop.waitForEvent('close', { timeout: 15000 }),
    link.click(),
  ]);
  await form.waitForTimeout(800);
  const applied = await form.evaluate(() => document.getElementById('CP1_AAA16U1_txtSosogCode').value.trim());
  if (applied !== deptCode) throw new Error(`수신부서 지정 실패 (현재 값: ${applied})`);
}

// ── 저장 흐름 (핵심 플로우 — CLI와 MCP 서버가 공유) ──────────────
/**
 * @param env {{context, dialogs, onLog?}} 로그인된(또는 직접 로그인 대기 가능한) 세션 컨텍스트
 * @param plan validatePlan을 거친 plan 객체
 * @returns {Promise<{type, gwanliNo, amount, messages}>}
 */
export async function saveJeonghyeong(env, plan) {
  const { context, dialogs } = env;
  const onLog = env.onLog || (() => {});
  const ft = FORM_TYPES[plan.type];
  let page = null;
  let form = null;
  try {
    page = await context.newPage();
    await ensureLogin(page, { onLog });
    await switchIdentity(page, plan.deptCode, { onLog, optional: true });

    await openList(page);
    onLog(`[추가] → ${plan.type} 폼`);
    form = await openForm(context, page, ft);

    const balui = await form.evaluate(() => document.getElementById('CP1_txtBaluiSosogCd').value.trim());
    if (balui !== String(plan.deptCode)) {
      throw new Error(`발의부서(${balui})가 plan.deptCode(${plan.deptCode})와 다름 — 신분 전환 확인 필요`);
    }

    await selectBudgetRow(context, form, plan.raw, onLog);

    onLog('필드 입력');
    const calc = String(plan.calc).replace(/×/g, '*').replace(/÷/g, '/');
    await form.fill('#CP1_txtJemog', plan.title);
    for (const [key, [selector]] of Object.entries(ft.fields)) {
      await form.fill(selector, String(plan[key]));
    }
    await form.fill(ft.dateField, plan.useDate);
    if (plan.rem) await form.fill('#CP1_txtRem', String(plan.rem));
    await form.fill('#CP1_txtSanchulNaeyeog', calc);
    await form.locator('#CP1_txtSanchulNaeyeog').blur(); // validDigit → 금액 자동계산
    await form.waitForTimeout(500);

    const amt = Number(await form.evaluate(() => document.getElementById('CP1_txtAmt').value.replace(/[^0-9-]/g, '')));
    if (amt !== plan.amount) {
      throw new Error(`산출내역 계산 금액(${amt})이 plan.amount(${plan.amount})와 다름 — calc 수식을 확인하세요: "${calc}"`);
    }

    for (let attempt = 1; attempt <= 2; attempt++) {
      const fromIdx = dialogs.length;
      onLog(`저장 시도 ${attempt}`);
      await form.click('#CP1_btnSave');
      const r = await waitSaveResult(form, dialogs, fromIdx);
      if (r.gwanliNo) {
        onLog(`저장 성공: ${r.gwanliNo}`);
        return { type: plan.type, gwanliNo: r.gwanliNo, amount: amt, messages: r.messages };
      }
      const rd = receiveDeptFor(plan);
      if (attempt === 1 && /수신|교학/.test(r.error || '')) {
        if (!rd) throw new Error(`저장 거부: "${r.error}" — 이 발의부서의 수신부서 규칙이 없습니다. plan.receiveDept에 수신부서 코드를 지정하거나 config.json의 receiveDept에 추가하세요.`);
        onLog(`저장 거부: "${r.error}" → 수신부서 ${rd} 지정 후 재시도`);
        await setReceiveDept(context, form, rd, onLog);
        continue;
      }
      throw new Error(`저장 실패: ${r.error || '원인 미상'} (메시지: ${r.messages.join(' | ') || '없음'})`);
    }
    throw new Error('저장 재시도 초과');
  } catch (error) {
    error.screenshot = await saveFailureShot(form || page, 'pumui-save');
    throw error;
  } finally {
    await form?.close().catch(() => {});
    await page?.close().catch(() => {});
  }
}

// ── 삭제 흐름 (핵심 플로우) ──────────────────────────────────
/**
 * 목록에서 품의번호가 '정확히' 같은 행 수를 센다 (부분일치 금지 — 보안 3차 K1).
 * mark=true면 그 행들에 클라이언트 DOM 표식(data-uwin-exact)을 붙인다(서버와 무관).
 * 앵커 텍스트가 품의번호와 완전히 같은 행만 인정하므로 2026B01234가 2026B012345 행에 걸리지 않는다.
 */
export async function countExactRows(page, gwanliNo, { mark = false } = {}) {
  return page.evaluate(({ no, mark }) => {
    document.querySelectorAll('tr[data-uwin-exact]').forEach((tr) => tr.removeAttribute('data-uwin-exact'));
    const rows = [...new Set([...document.querySelectorAll('a')]
      .filter((a) => (a.innerText || '').trim() === no)
      .map((a) => a.closest('tr'))
      .filter(Boolean))];
    if (mark) rows.forEach((tr, i) => tr.setAttribute('data-uwin-exact', String(i)));
    return rows.length;
  }, { no: String(gwanliNo).trim(), mark });
}

export async function deleteJeonghyeong(env, gwanliNo, deptCode) {
  const { context, dialogs } = env;
  const onLog = env.onLog || (() => {});
  let page = null;
  try {
    page = await context.newPage();
    await ensureLogin(page, { onLog });
    if (deptCode) await switchIdentity(page, deptCode, { onLog, optional: true });

    await openList(page);
    onLog('목록 조회');
    await page.click('#CP1_btnFrDt'); // 3월1일~현재 조회
    await page.waitForLoadState('load', { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(1500);

    const hits = await countExactRows(page, gwanliNo, { mark: true });
    if (hits === 0) throw new Error(`목록에서 품의번호 ${gwanliNo}와 정확히 일치하는 행을 찾지 못함 — 번호를 다시 확인하세요`);
    if (hits > 1) throw new Error(`품의번호 ${gwanliNo}와 일치하는 행이 ${hits}건 — 삭제 중단`);
    await page.locator('tr[data-uwin-exact="0"] input[type=checkbox]').first().check();

    const fromIdx = dialogs.length;
    onLog('[삭제] 클릭');
    await page.click('#CP1_btnDelete');
    await page.waitForTimeout(3000);

    await page.click('#CP1_btnFrDt');
    await page.waitForLoadState('load', { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const remains = await countExactRows(page, gwanliNo);
    const messages = dialogs.slice(fromIdx).map((d) => d.message);
    if (remains > 0) throw new Error(`삭제 후에도 목록에 남아 있음 (메시지: ${messages.join(' | ')})`);

    onLog('삭제 확인 완료');
    return { deleted: gwanliNo, messages };
  } catch (error) {
    error.screenshot = await saveFailureShot(page, 'pumui-delete');
    throw error;
  } finally {
    await page?.close().catch(() => {});
  }
}

// ── CLI 래퍼 ─────────────────────────────────────────────────
export async function runSave(jsonPath, { onLog = () => {} } = {}) {
  const t0 = Date.now();
  const plan = loadPlan(jsonPath);
  const { browser, context, dialogs } = await launch();
  try {
    const r = await saveJeonghyeong({ context, dialogs, onLog }, plan);
    emitResult({ ok: true, ...r, ms: Date.now() - t0 });
    await browser.close();
    process.exit(0);
  } catch (error) {
    await failExit({ name: 'pumui-save', error, dialogs });
  } finally {
    await browser.close().catch(() => {});
  }
}

export async function runDelete(gwanliNo, deptCode, { onLog = () => {} } = {}) {
  const t0 = Date.now();
  const { browser, context, dialogs } = await launch();
  try {
    const r = await deleteJeonghyeong({ context, dialogs, onLog }, gwanliNo, deptCode);
    emitResult({ ok: true, ...r, ms: Date.now() - t0 });
    await browser.close();
    process.exit(0);
  } catch (error) {
    await failExit({ name: 'pumui-delete', error, dialogs });
  } finally {
    await browser.close().catch(() => {});
  }
}
