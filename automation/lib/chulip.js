// ─────────────────────────────────────────────────────────────
//  출입권한신청 (CIH09U 목록 / CIH09U_01 신청 폼) 결정적 플로우
//  셀렉터·함정: docs/recon-uwin.md 14차 정찰 · 매뉴얼: docs/references/uwin-manuals.md
//
//  매뉴얼 절차(행정실무 참고서): 신규신청 → 성명 확인 → 호실추가 → 전자결재 →
//  공문 접수 후 신분증 지참 종합상황실 방문.
//  ADR-0006: 자동화는 호실추가('작성' 상태)까지. 전자결재부터는 사람.
// ─────────────────────────────────────────────────────────────
import fs from 'node:fs';
import { launch, ensureLogin, saveFailureShot, emitResult, failExit } from './uwin.js';

const BASE = 'https://uwin.ulsan.ac.kr';
export const LIST_URL = BASE + '/GEFF/GENA/H/CIH09U.aspx?&UWIN_CD=A&SYSTEM_CD=&seq=1&pid=FBCIH09U';
// 원스탑(A계열) 진입 튕김 복구용 경유지 [12차 정찰]
const DETOUR_URL = BASE + '/GEFF/PSNL/C/CAC27G.aspx?&UWIN_CD=A&SYSTEM_CD=C&seq=1&pid=AACAC27G&IS_ADMIN=1';

// ── plan 검증 ────────────────────────────────────────────────
//  { building(건물명 키워드), room(호실 키워드), sayu(사유) }  ← 전부 필수
export function validatePlan(plan) {
  const errors = [];
  for (const k of ['building', 'room', 'sayu']) if (!plan[k]) errors.push(`${k} 누락`);
  if (errors.length) throw new Error(`plan 오류: ${errors.join(' / ')}`);
  return plan;
}

export function loadPlan(jsonPath) {
  return validatePlan(JSON.parse(fs.readFileSync(jsonPath, 'utf8')));
}

async function openList(page, onLog) {
  for (let i = 0; i < 4; i++) {
    await page.goto(LIST_URL, { waitUntil: 'load', timeout: 40000 }).catch(() => {});
    await page.waitForTimeout(2500);
    if (await page.locator('#CP1_tbarBtn1_New').count()) return;
    onLog(`목록 진입 튕김(${page.url().slice(0, 55)}) — A계열 경유 후 재시도 ${i + 1}`);
    await page.goto(DETOUR_URL, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(2000);
  }
  throw new Error('출입권한신청(CIH09U) 진입 실패 — 셸로 계속 튕김');
}

async function searchList(page) {
  await page.click('#CP1_tbarBtn2_Search').catch(() => {});
  await page.waitForTimeout(2000);
}

// ── 검색 팝업 공통 (CPopGeonmulSearch/CPopHosilSearch — CPop 표준 패턴) ──
async function pickFromPopup(context, page, openSelector, keyword, label, onLog) {
  onLog(`${label} 검색 팝업: "${keyword}"`);
  const [pop] = await Promise.all([
    context.waitForEvent('page', { timeout: 15000 }),
    page.click(openSelector),
  ]);
  await pop.waitForLoadState('domcontentloaded');
  await pop.locator('#CP1_txtKeyword').waitFor({ state: 'visible', timeout: 15000 });
  await pop.fill('#CP1_txtKeyword', keyword);
  await pop.click('#CP1_tbarBtn_Search').catch(() => {});
  await pop.waitForTimeout(1500).catch(() => {});
  // 결과가 1건이면 팝업이 자동 선택 후 스스로 닫힘 [14차 정찰]
  if (pop.isClosed()) {
    onLog(`${label} 단일 결과 자동 선택`);
    await page.waitForTimeout(1200);
    return keyword;
  }
  const row = pop.locator('tr').filter({ hasText: keyword }).first();
  if (!(await row.count())) {
    await pop.close().catch(() => {});
    throw new Error(`${label} 검색에서 "${keyword}" 미검색`);
  }
  const rowText = (await row.innerText()).replace(/\s+/g, ' ').trim();
  // 행 클릭이 팝업을 닫으면서 클릭 프라미스가 'page closed'로 거부될 수 있음 — 닫힘 = 성공
  const closed = pop.waitForEvent('close', { timeout: 15000 }).then(() => true).catch(() => false);
  try {
    await row.locator('a').first().click({ timeout: 5000 });
  } catch {
    if (!pop.isClosed()) await row.click().catch(() => {});
  }
  await closed;
  await page.waitForTimeout(1200);
  return rowText;
}

// ── 신청(작성) 흐름 ──────────────────────────────────────────
export async function saveChulip(env, plan) {
  const { context, dialogs } = env;
  const onLog = env.onLog || (() => {});
  let page = null;
  try {
    page = await context.newPage();
    await ensureLogin(page, { onLog });
    await openList(page, onLog);

    onLog('신청 폼 진입 ([추가] → CIH09U_01)');
    await page.click('#CP1_tbarBtn1_New');
    await page.locator('#CP1_btnGeonmul').waitFor({ state: 'visible', timeout: 15000 });
    const applicant = await page.evaluate(() => ({
      sabeon: document.getElementById('CP1_txtSabeon')?.value ?? '',
      name: document.getElementById('CP1_txtNm')?.value ?? '',
    }));
    onLog(`신청자 확인 완료 (${applicant.sabeon ? '사번 있음' : '사번 없음'} — 이름·사번은 로그에 남기지 않음)`);

    const building = await pickFromPopup(context, page, '#CP1_btnGeonmul', plan.building, '건물', onLog);
    const geonmulNo = await page.locator('#CP1_txtGeonmulNo').inputValue().catch(() => '');
    if (!geonmulNo) throw new Error('건물 선택 미반영 (건물번호 비어 있음)');
    const room = await pickFromPopup(context, page, '#CP1_btnHosil', plan.room, '호실', onLog);
    const hosilNo = await page.locator('#CP1_txtHosilNo').inputValue().catch(() => '');
    if (!hosilNo) throw new Error('호실 선택 미반영 (호실번호 비어 있음)');
    await page.fill('#CP1_txtSayu', String(plan.sayu));

    const fromIdx = dialogs.length;
    onLog('[호실추가] 클릭 (작성 상태까지 — 전자결재 아님)');
    await page.click('#CP1_tbarBtn1_New'); // 폼 안에서는 이 id가 '호실추가' [14차 정찰]
    await page.waitForTimeout(3500);
    const messages = dialogs.slice(fromIdx).map((d) => d.message);
    const gwanriNo = await page.evaluate(() => document.getElementById('CP1_txtGwanri_no')?.value ?? '');
    const listed = await page.locator('tr').filter({ hasText: plan.sayu }).count();
    if (!gwanriNo && !listed) throw new Error(`호실추가 결과 미확인 (메시지: ${messages.join(' | ')})`);
    onLog(`호실추가 완료 — 관리번호 ${gwanriNo || '(미표시)'}`);
    return { gwanriNo: gwanriNo || null, applicant, building, room, messages };
  } catch (error) {
    error.screenshot = await saveFailureShot(page, 'chulip-save');
    throw error;
  } finally {
    await page?.close().catch(() => {});
  }
}

// ── 삭제 흐름 (목록 체크박스 + [삭제]) ───────────────────────
export async function deleteChulip(env, matchText) {
  const { context, dialogs } = env;
  const onLog = env.onLog || (() => {});
  let page = null;
  try {
    page = await context.newPage();
    await ensureLogin(page, { onLog });
    await openList(page, onLog);
    await searchList(page);

    const rows = page.locator('tr').filter({ hasText: matchText });
    const n = await rows.count();
    if (!n) throw new Error(`목록에서 "${matchText}" 행을 찾지 못함`);
    if (n > 1) throw new Error(`"${matchText}" 행이 ${n}건 — 고유한 텍스트로 다시 지정`);
    await rows.first().locator('input[type=checkbox]').first().check();

    const fromIdx = dialogs.length;
    onLog('[삭제] 클릭');
    await page.click('#CP1_tbarBtn1_Delete');
    await page.waitForTimeout(3500);

    await searchList(page);
    const remains = await page.locator('tr').filter({ hasText: matchText }).count();
    const messages = dialogs.slice(fromIdx).map((d) => d.message);
    if (remains > 0) throw new Error(`삭제 후에도 목록에 남아 있음 (메시지: ${messages.join(' | ')})`);
    onLog('삭제 확인 완료');
    return { deleted: matchText, messages };
  } catch (error) {
    error.screenshot = await saveFailureShot(page, 'chulip-delete');
    throw error;
  } finally {
    await page?.close().catch(() => {});
  }
}

// ── CLI 래퍼 ─────────────────────────────────────────────────
export async function runSaveChulip(jsonPath, { onLog = () => {} } = {}) {
  const t0 = Date.now();
  const plan = loadPlan(jsonPath);
  const { browser, context, dialogs } = await launch();
  try {
    const r = await saveChulip({ context, dialogs, onLog }, plan);
    emitResult({ ok: true, ...r, ms: Date.now() - t0 });
    await browser.close();
    process.exit(0);
  } catch (error) {
    await failExit({ name: 'chulip-save', error, dialogs });
  } finally {
    await browser.close().catch(() => {});
  }
}

export async function runDeleteChulip(matchText, { onLog = () => {} } = {}) {
  const t0 = Date.now();
  const { browser, context, dialogs } = await launch();
  try {
    const r = await deleteChulip({ context, dialogs, onLog }, matchText);
    emitResult({ ok: true, ...r, ms: Date.now() - t0 });
    await browser.close();
    process.exit(0);
  } catch (error) {
    await failExit({ name: 'chulip-delete', error, dialogs });
  } finally {
    await browser.close().catch(() => {});
  }
}
