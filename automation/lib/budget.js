// ─────────────────────────────────────────────────────────────
//  예산행 잔액 조회 플로우 (읽기 전용) — CLI(budget.js)와 MCP 서버가 공유
//  경로: 목록 → [추가] → 소모품비 폼 → [원클릭예산] 팝업 그리드 파싱
// ─────────────────────────────────────────────────────────────
import { ensureLogin, switchIdentity, IDENTITIES, saveFailureShot } from './uwin.js';
import { LIST_URL } from './jeonghyeong.js';

const FORM_GB_SOMOPUM = 'H79103';

/**
 * @param env {{context, dialogs, onLog?}}
 * @returns {Promise<{dept, deptName, hoegyeYy, count, rows}>}
 */
export async function queryBudget(env, dept) {
  const { context } = env;
  const onLog = env.onLog || (() => {});
  let page = null;
  let formPopup = null;
  let budgetPopup = null;
  try {
    page = await context.newPage();
    await ensureLogin(page, { onLog });

    // 요청 부서가 겸직 신분이면 그 신분으로 전환 (아니면 예산부서로 취급)
    await switchIdentity(page, dept, { onLog, optional: true });

    onLog('내부품의작성 목록 진입');
    for (let attempt = 1; attempt <= 3; attempt++) {
      await page.goto(LIST_URL, { waitUntil: 'domcontentloaded' });
      try {
        await page.locator('#CP1_btnNew').waitFor({ state: 'visible', timeout: 15000 });
        break;
      } catch (e) {
        if (attempt === 3) throw e;
      }
    }

    onLog('[추가] → 품의 등록 폼');
    [formPopup] = await Promise.all([
      context.waitForEvent('page', { timeout: 15000 }),
      page.click('#CP1_btnNew'),
    ]);
    await formPopup.waitForLoadState('domcontentloaded');
    await formPopup.locator('#CP1_ddlFormGb').waitFor({ state: 'visible', timeout: 15000 });

    onLog('분류 = 소모품비 → 전용 폼 리다이렉트');
    await Promise.all([
      formPopup.waitForURL(/CDB29U_13/, { timeout: 20000 }),
      formPopup.selectOption('#CP1_ddlFormGb', FORM_GB_SOMOPUM),
    ]);
    await formPopup.locator('#CP1_btnYesan').waitFor({ state: 'visible', timeout: 15000 });

    onLog('[원클릭예산] 팝업');
    [budgetPopup] = await Promise.all([
      context.waitForEvent('page', { timeout: 15000 }),
      formPopup.click('#CP1_btnYesan'),
    ]);
    await budgetPopup.waitForLoadState('domcontentloaded');
    await budgetPopup.locator('#CP1_grdView').waitFor({ state: 'attached', timeout: 20000 });

    // 예산부서 드롭다운이 요청 부서와 다르면 전환 (WebForms postback → 문서 리로드)
    // 항목 글자가 빈 계정이 있다 → 글자가 없으면 코드 값으로 (2026-09-29 교원 계정: 선택지가 빈 목록으로 돌아가 되묻기만 반복)
    const ddl = budgetPopup.locator('#CP1_ddlYesanSosogCd');
    const options = await ddl.evaluate((s) => [...s.options].map((o) => ({ value: o.value, text: o.text.trim() || o.value })));
    const current = await ddl.inputValue();
    let use = dept;
    if (!options.some((o) => o.value === dept)) {
      // 예산부서가 하나로 정해진 계정: 요청 부서(보통 로그인 소속)가 목록에 없어도 쓸 수 있는 예산은 그 하나뿐이다
      const real = options.filter((o) => o.value);
      if (real.length > 1) throw new Error(`예산부서 드롭다운에 ${dept} 없음 — 가능: ${real.map((o) => o.text).join(' / ')}`);
      // 하나뿐이면 그 부서, 하나도 없으면(드롭다운이 비어 있는 계정) 바꾸지 않고 화면에 뜬 예산행을 그대로 읽는다
      use = real.length === 1 ? real[0].value : null;
      onLog(`예산부서가 하나로 정해진 계정 — ${dept} 대신 ${use || '화면에 뜬 예산행'}`);
    }
    if (use && current !== use) {
      onLog(`예산부서 전환: ${current} → ${use}`);
      await Promise.all([
        budgetPopup.waitForLoadState('load', { timeout: 20000 }),
        ddl.selectOption(use),
      ]);
      await budgetPopup.locator('#CP1_grdView').waitFor({ state: 'attached', timeout: 20000 });
    }
    const deptName = use ? (options.find((o) => o.value === use) || {}).text || null : null;
    const hoegyeYy = await budgetPopup.locator('#CP1_txtHoegyeYy').inputValue().catch(() => null);

    // 그리드 파싱 — 보이는 컬럼 + 숨은 코드 컬럼 전부 (행 재선택용으로 raw 보존)
    const rows = await budgetPopup.evaluate(() => {
      const t = document.querySelector('#CP1_grdView');
      const out = [];
      for (let i = 1; i < t.rows.length; i++) {
        const c = [...t.rows[i].cells].map((x) => (x.innerText || '').replace(/\s+/g, ' ').trim());
        if (c.length < 18) continue;
        const acct = c[2].match(/^(\d{4})\s+(.+?)\s+(\d{2})\s+(.*)$/);
        out.push({
          seq: Number(c[0]) || c[0],
          accountCode: acct ? `${acct[1]}-${acct[3]}-${c[16]}` : null,
          accountName: acct ? `${acct[2]}${acct[4] ? ' > ' + acct[4] : ''}` : c[2],
          budgetDept: c[10],
          projectName: c[4],
          calcBasis: c[5],
          balance: Number(c[6].replace(/[^0-9-]/g, '')) || 0,
          raw: {
            회계연도: c[7], 회계구분: c[8], 사업장구분: c[9], 예산부서: c[10], 사업코드: c[11],
            재원구분: c[12], 계정과목코드: c[13], 예산구분: c[14], 단위사업코드: c[15],
            산출근거코드: c[16], 예산요구번호: c[17],
            cells: c,
          },
        });
      }
      return out;
    });
    if (!rows.length) throw new Error('예산 그리드가 비어 있음');

    const got = use || rows[0]?.raw?.예산부서 || current || dept; // 드롭다운이 비면 예산행에 적힌 예산부서
    return { dept: got, ...(got !== dept ? { requestedDept: dept } : {}), deptName, hoegyeYy, count: rows.length, rows };
  } catch (error) {
    error.screenshot = await saveFailureShot(budgetPopup || formPopup || page, 'budget');
    throw error;
  } finally {
    await budgetPopup?.close().catch(() => {});
    await formPopup?.close().catch(() => {});
    await page?.close().catch(() => {});
  }
}

/**
 * 현재 신분에서 쓸 수 있는 예산부서 목록 (읽기 전용 — 품의 폼과 원클릭예산 팝업을 열어 드롭다운만 읽고 닫는다, 저장 없음).
 * 신분 전환은 호출자가 먼저 한다. 내부품의작성 권한이 없는 신분이면 {ok:false, reason}.
 * @returns {Promise<{ok: boolean, depts?: Array<{code, name}>, current?: string, reason?: string}>}
 */
export async function readBudgetDepts(env) {
  const { context } = env;
  const onLog = env.onLog || (() => {});
  let page = null; let formPopup = null; let budgetPopup = null;
  try {
    page = await context.newPage();
    let okList = false;
    for (let attempt = 1; attempt <= 3 && !okList; attempt++) { // 로그인·신분 전환 직후엔 레거시 화면이 한두 번 튕긴다
      await page.goto(LIST_URL, { waitUntil: 'domcontentloaded' }).catch(() => {});
      okList = await page.locator('#CP1_btnNew').waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false);
    }
    if (!okList) return { ok: false, reason: '내부품의작성 화면에 들어가지 못함(권한 없음 또는 진입 실패)' };
    [formPopup] = await Promise.all([context.waitForEvent('page', { timeout: 15000 }), page.click('#CP1_btnNew')]);
    await formPopup.waitForLoadState('domcontentloaded');
    await formPopup.locator('#CP1_ddlFormGb').waitFor({ state: 'visible', timeout: 15000 });
    await Promise.all([formPopup.waitForURL(/CDB29U_13/, { timeout: 20000 }), formPopup.selectOption('#CP1_ddlFormGb', FORM_GB_SOMOPUM)]);
    await formPopup.locator('#CP1_btnYesan').waitFor({ state: 'visible', timeout: 15000 });
    [budgetPopup] = await Promise.all([context.waitForEvent('page', { timeout: 15000 }), formPopup.click('#CP1_btnYesan')]);
    await budgetPopup.waitForLoadState('domcontentloaded');
    await budgetPopup.locator('#CP1_grdView').waitFor({ state: 'attached', timeout: 20000 }).catch(() => {});
    const ddl = budgetPopup.locator('#CP1_ddlYesanSosogCd');
    await ddl.waitFor({ state: 'attached', timeout: 20000 });
    const options = await ddl.evaluate((s) => [...s.options].filter((o) => o.value).map((o) => ({ code: o.value, name: o.text.trim().replace(/^\[\d+\]\s*/, '') || o.value })));
    const current = await ddl.inputValue().catch(() => null);
    onLog(`예산부서 ${options.length}개`);
    return { ok: true, depts: options, current };
  } catch (e) {
    return { ok: false, reason: e.message.split('\n')[0].slice(0, 160) };
  } finally {
    await budgetPopup?.close().catch(() => {});
    await formPopup?.close().catch(() => {});
    await page?.close().catch(() => {});
  }
}
