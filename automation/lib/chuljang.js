// ─────────────────────────────────────────────────────────────
//  출장신청및정산 (CAC27S 목록 / CAC27U 신청 폼) 결정적 플로우
//  셀렉터·함정: docs/recon-uwin.md 12~13차 정찰 확정 (2026-08-28)
//
//  ADR-0006: 저장 = 진행상태 '출장작성'까지. 출장신청(제출)은 사람이 화면에서.
//  '출장작성' 상태는 접수부서에 노출되지 않는 개인 작성 단계.
// ─────────────────────────────────────────────────────────────
import fs from 'node:fs';
import { launch, ensureLogin, saveFailureShot, emitResult, failExit, fetchUserHttp, gotoLegacy } from './uwin.js';

/** 출장자 지정 정규화: "이름", "이름/소속키워드", "이름(소속)", "이름/사번", {name, dept, sabeon} → {name, dept, sabeon} */
export function normalizeTravelers(list) {
  if (!list) return [];
  const arr = Array.isArray(list) ? list : String(list).split(/[,，、·]/);
  return arr.map((x) => {
    if (x && typeof x === 'object') return { name: String(x.name || '').trim(), dept: x.dept ? String(x.dept).trim() : '', sabeon: x.sabeon ? String(x.sabeon).trim() : '' };
    const s = String(x || '').trim(); if (!s) return null;
    const m = s.match(/^([^\/(]+?)\s*(?:[\/(]\s*([^)]+?)\s*\)?)?$/);
    const tail = (m?.[2] || '').trim();
    return { name: (m?.[1] || s).trim(), dept: /^\d{5,}$/.test(tail) ? '' : tail, sabeon: /^\d{5,}$/.test(tail) ? tail : '' };
  }).filter((t) => t && t.name);
}

export const LIST_URL = 'https://uwin.ulsan.ac.kr/GEFF/PSNL/C/CAC27S.aspx?&UWIN_CD=H&SYSTEM_CD=C&seq=3&pid=AJCAC27S&IS_ADMIN=1';

// 출장구분 옵션 [12차 정찰: CP1_ddlChuljang_gb · 14차에서 출강및현장학습 추가 확인]
const CHULJANG_GB = ['일반출장', '교육출장', '협의회및세미나', '학회(학술회의)', '연구활동', '출강및현장학습'];
// 교육구분 옵션 [14차 정찰: CP1_ddlGyoyug_gb — 출장구분이 교육출장일 때만 enabled]
export const GYOYUG_GB = ['직무기초교육', '직무전문교육', '해외연수', '관리자교육', '조직문화교육', '법정의무교육'];

// ── plan 검증 ────────────────────────────────────────────────
//  { purpose(출장명/목적), region(출장지역명), gigwan(기관명 — 서버 필수,
//    없으면 "해당없음" 등 명시), frDate, toDate,                    ← 필수
//    gyeongyuji?(경유지), chuljangGb?='일반출장',
//    frTime?='09', toTime?='18', jeopsuDept?='총무인사팀', rem?(비고) }
export function validatePlan(plan) {
  const errors = [];
  for (const k of ['purpose', 'region', 'gigwan', 'frDate', 'toDate']) {
    if (!plan[k]) errors.push(`${k} 누락${k === 'gigwan' ? ' (서버 필수 — 해당 없으면 "해당없음")' : ''}`);
  }
  const norm = (d) => String(d || '').replaceAll('-', '.');
  const dateRe = /^\d{4}\.\d{2}\.\d{2}$/;
  const frDate = norm(plan.frDate);
  const toDate = norm(plan.toDate);
  if (plan.frDate && !dateRe.test(frDate)) errors.push(`frDate 형식 오류(${plan.frDate}) — YYYY.MM.DD`);
  if (plan.toDate && !dateRe.test(toDate)) errors.push(`toDate 형식 오류(${plan.toDate}) — YYYY.MM.DD`);
  if (frDate && toDate && frDate > toDate) errors.push('frDate가 toDate보다 늦음');
  const chuljangGb = plan.chuljangGb || '일반출장';
  if (!CHULJANG_GB.includes(chuljangGb)) errors.push(`chuljangGb "${chuljangGb}" — 가능: ${CHULJANG_GB.join('·')}`);
  if (plan.gyoyugGb && chuljangGb !== '교육출장') errors.push('gyoyugGb(교육구분)는 출장구분이 교육출장일 때만 지정 가능 [14차]');
  if (plan.gyoyugGb && !GYOYUG_GB.includes(plan.gyoyugGb)) errors.push(`gyoyugGb "${plan.gyoyugGb}" — 가능: ${GYOYUG_GB.join('·')}`);
  // 시간은 폼 select가 01~24 두 자리 정시 값만 받음 [14차] — "08:00"·"8" 류 입력을 정규화
  const normTm = (t, def) => {
    if (t == null || t === '') return def;
    const m = /^(\d{1,2})(?::00)?$/.exec(String(t).trim());
    const h = m ? m[1].padStart(2, '0') : null;
    if (!h || Number(h) < 1 || Number(h) > 24) { errors.push(`시간 "${t}" — 01~24 정시만 가능 (예: "08")`); return def; }
    return h;
  };
  const frTime = normTm(plan.frTime, '09');
  const toTime = normTm(plan.toTime, '18');
  const travelers = normalizeTravelers(plan.travelers);
  if (errors.length) throw new Error(`plan 오류: ${errors.join(' / ')}`);
  return {
    ...plan, frDate, toDate, chuljangGb, frTime, toTime,
    jeopsuDept: plan.jeopsuDept || '총무인사팀',
    travelers, includeSelf: plan.includeSelf !== false,
  };
}

// ── 출장자 탭 등록 (기본정보 저장 후) — 정찰 §4 셀렉터 ────────
// 흐름: [출장자 탭 #CP1_btnTabPerson] → [추가 #CP1_tbarBtn_New] 팝업(CAC27S_01 출장자 등록)
//       → [#CP1_btnId] 교직원조회 팝업(CAPopUserSearchArg_03) → 성명 검색 → 행 클릭(부모 팝업에 사번·성명·소속·은행·계좌 자동 채움)
//       → [#CP1_tbarBtn_Save] (confirm 자동 승인)
// 동명이인은 사번 또는 소속 키워드로 고르고, 못 고르면 후보를 돌려준다 (첫 행을 임의로 고르지 않음 — 15차 교훈).
async function addTravelers(context, page, travelers, { onLog, dialogs }) {
  const results = [];
  onLog(`출장자 탭 진입 (등록 대상 ${travelers.length}명)`);
  await page.click('#CP1_btnTabPerson');
  await page.waitForTimeout(2500);
  for (const t of travelers) {
    let pop = null, pop2 = null;
    try {
      onLog(`출장자 등록: ${t.name}${t.dept ? ` (${t.dept})` : ''}${t.sabeon ? ` [${t.sabeon}]` : ''}`);
      [pop] = await Promise.all([context.waitForEvent('page', { timeout: 15000 }), page.click('#CP1_tbarBtn_New')]);
      await pop.waitForLoadState('domcontentloaded');
      await pop.locator('#CP1_btnId').waitFor({ state: 'visible', timeout: 15000 });
      [pop2] = await Promise.all([context.waitForEvent('page', { timeout: 15000 }), pop.click('#CP1_btnId')]);
      await pop2.waitForLoadState('domcontentloaded');
      await pop2.locator('#CP1_txtKeyword').waitFor({ state: 'visible', timeout: 15000 });
      await pop2.fill('#CP1_txtKeyword', t.name);
      await pop2.click('#CP1_tbarBtn_Search');
      await pop2.waitForTimeout(1800);
      // 결과 그리드: 순번 · 사번 · 성명 · 생년월일 · 소속 · 직종(직급) · 은행 · 계좌번호
      // 실측 열: 순번 · 사번 · 성명 · (숨은 열) · 생년월일 · 소속 · 직종(직급) · 은행 · 계좌 — 생년월일 위치를 기준으로 소속을 찾는다
      const raw = await pop2.evaluate(() => [...document.querySelectorAll('#CP1_grdView tr')]
        .map((tr, i) => ({ i, c: [...tr.cells].map((x) => (x.innerText || '').replace(/\s+/g, ' ').trim()) }))
        .filter((r) => r.c.length >= 6 && /^\d+$/.test(r.c[0])));
      const seen = new Set();
      // 숨은 열에 같은 날짜가 한 번 더 있어 '마지막' 날짜 열 기준으로 소속·직종을 찾는다
      const rows = raw.map((r) => { const d = r.c.findLastIndex((x) => /^\d{4}\.\d{2}\.\d{2}$/.test(x)); return { ...r, sabeon: r.c[1], name: r.c[2], sosog: d >= 0 ? r.c[d + 1] || '' : r.c[4] || '', jik: d >= 0 ? r.c[d + 2] || '' : r.c[5] || '' }; })
        .filter((r) => { if (seen.has(r.sabeon)) return false; seen.add(r.sabeon); return true; }); // 겸직 중복 행 제거
      let cands = rows.filter((r) => r.name === t.name);
      if (!cands.length) cands = rows.filter((r) => r.name.includes(t.name));
      if (t.sabeon) cands = cands.filter((r) => r.sabeon === t.sabeon);
      else if (t.dept) cands = cands.filter((r) => r.sosog.includes(t.dept) || r.jik.includes(t.dept));
      const candidates = rows.map((r) => `${r.name} · 사번 ${r.sabeon} · ${r.sosog} · ${r.jik}`);
      if (cands.length !== 1) {
        results.push({ name: t.name, ok: false, reason: rows.length ? (cands.length ? '동명이인 — 소속 또는 사번으로 지정 필요' : '검색 결과 중 일치 없음') : '교직원조회 결과 없음', candidates });
        await pop2.close().catch(() => {}); await pop.close().catch(() => {});
        continue;
      }
      const row = pop2.locator('#CP1_grdView tr').nth(cands[0].i);
      const link = row.locator('a');
      await Promise.all([
        pop2.waitForEvent('close', { timeout: 15000 }).catch(() => {}),
        (await link.count()) ? link.first().click() : row.locator('td').nth(2).click(),
      ]);
      await pop.waitForTimeout(1500);
      const filledId = await pop.locator('#CP1_txtChuljangja_Id').inputValue().catch(() => '');
      const filledNm = await pop.locator('#CP1_txtChuljangja_Nm').inputValue().catch(() => '');
      if (!filledId) throw new Error('교직원조회 선택 후 출장자 필드가 채워지지 않음');
      const fromIdx = dialogs.length;
      await Promise.all([pop.waitForEvent('close', { timeout: 8000 }).catch(() => {}), pop.click('#CP1_tbarBtn_Save')]);
      await page.waitForTimeout(2500);
      if (!pop.isClosed()) await pop.close().catch(() => {});
      const msgs = dialogs.slice(fromIdx).map((d) => d.message).filter((m) => !/저장하시겠습니까/.test(m));
      results.push({ name: filledNm || cands[0].name, sabeon: cands[0].sabeon, sosog: cands[0].sosog, ok: true, messages: msgs });
    } catch (e) {
      results.push({ name: t.name, ok: false, reason: String(e.message || e).split('\n')[0] });
      await pop2?.close().catch(() => {}); await pop?.close().catch(() => {});
    }
  }
  // 등록 결과 확인: 출장자 탭 그리드 재조회
  await page.click('#CP1_btnTabPerson').catch(() => {});
  await page.waitForTimeout(2000);
  const grid = await page.evaluate(() => [...document.querySelectorAll('#CP1_grdView tr')].map((tr) => (tr.innerText || '').replace(/\s+/g, ' ').trim()).filter(Boolean));
  for (const r of results) if (r.ok && !grid.some((g) => g.includes(r.name))) { r.ok = false; r.reason = '저장 후 출장자 목록에 보이지 않음'; }
  // 표 원문은 돌려주지 않는다 — 출장자 탭 표에 은행·계좌 열이 있어 결과(서버·로그)에 실릴 수 있다. 확인은 위에서 끝냈고 줄 수만
  return { results, gridRows: grid.length };
}

/** 저장 직후(같은 페이지) 본인 + 동행 출장자 등록. plan.includeSelf면 로그인 사용자를 사번으로 먼저 등록 */
async function registerTravelers(context, page, plan, { onLog, dialogs }) {
  const list = [];
  if (plan.includeSelf) {
    const me = await fetchUserHttp(context).catch(() => null);
    if (me?.name) list.push({ name: me.name, sabeon: me.sabeon || '', dept: '' });
  }
  for (const t of plan.travelers || []) if (!list.some((x) => x.name === t.name && (!t.sabeon || x.sabeon === t.sabeon))) list.push(t);
  if (!list.length) return { results: [], gridRows: 0 };
  return addTravelers(context, page, list, { onLog, dialogs });
}

/** 이미 저장된 '출장작성' 건의 출장예산 탭 입력 (목록에서 출장명으로 재진입) */
export async function setBudgetOnRecord(env, matchText, plan) {
  const { context, dialogs } = env;
  const onLog = env.onLog || (() => {});
  let page = null;
  try {
    page = await context.newPage();
    await ensureLogin(page, { onLog });
    await openList(page, onLog);
    await searchList(page, plan?.frDate);
    const rows = page.locator('tr').filter({ hasText: matchText });
    const n = await rows.count();
    if (!n) throw new Error(`목록에서 "${matchText}" 행을 찾지 못함`);
    if (n > 1) throw new Error(`"${matchText}" 행이 ${n}건 — 고유한 출장명으로 다시 지정`);
    await rows.first().locator('a').first().click();
    await page.locator('#CP1_tbarBtn_Save').waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForTimeout(1500);
    const sincheongNo = await page.evaluate(() => document.getElementById('CP1_txtSincheong_No')?.value ?? '');
    const purpose = await page.evaluate(() => document.getElementById('CP1_txtMogjeog')?.value ?? '');
    const region = await page.evaluate(() => document.getElementById('CP1_txtjiyeog_nm')?.value ?? '');
    const budget = await setBudgetTab(context, page, { purpose, region, ...plan }, { onLog, dialogs });
    return { sincheongNo, budget };
  } catch (error) {
    error.screenshot = await saveFailureShot(page, 'chuljang-budget');
    throw error;
  } finally {
    await page?.close().catch(() => {});
  }
}

/** 이미 저장된 '출장작성' 건에 출장자 추가 (목록에서 출장명으로 재진입) */
export async function addTravelersToRecord(env, matchText, travelers, frDate) { // frDate(선택): 목록 기간을 그 날이 들어가게
  const { context, dialogs } = env;
  const onLog = env.onLog || (() => {});
  let page = null;
  try {
    page = await context.newPage();
    await ensureLogin(page, { onLog });
    await openList(page, onLog);
    await searchList(page, frDate);
    const rows = page.locator('tr').filter({ hasText: matchText });
    const n = await rows.count();
    if (!n) throw new Error(`목록에서 "${matchText}" 행을 찾지 못함`);
    if (n > 1) throw new Error(`"${matchText}" 행이 ${n}건 — 고유한 출장명으로 다시 지정`);
    await rows.first().locator('a').first().click();
    await page.locator('#CP1_tbarBtn_Save').waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForTimeout(1500);
    const sincheongNo = await page.evaluate(() => document.getElementById('CP1_txtSincheong_No')?.value ?? '');
    const r = await addTravelers(context, page, normalizeTravelers(travelers), { onLog, dialogs });
    return { sincheongNo, ...r };
  } catch (error) {
    error.screenshot = await saveFailureShot(page, 'chuljang-travelers');
    throw error;
  } finally {
    await page?.close().catch(() => {});
  }
}

export function loadPlan(jsonPath) {
  return validatePlan(JSON.parse(fs.readFileSync(jsonPath, 'utf8')));
}

// ── 진입 (직접 URL 튕김 복구 — 12차 정찰) ────────────────────
async function openList(page, onLog) {
  // 튕김(셸/통합로그인)이면 gotoLegacy가 헤디드 로그인 창으로 레거시 세션을 복구한 뒤 재시도한다
  if (await gotoLegacy(page, LIST_URL, '#CP1_tbarBtn_New', { onLog, tries: 3 })) return;
  throw new Error('출장 목록(CAC27S) 진입 실패 — 로그인 창에서 로그인했는지 확인 후 다시 시도');
}

// 목록 조회 기간: 화면 기본값은 대략 지난달 1일~다음 달 1일이라, 그 밖의 출장은 목록에 안 나온다.
// around(출장일 'YYYY.MM.DD')를 주면 그 날이 들어가게 기간을 넓힌 뒤 [조회] — 2026-10-02 L3 점검: 11/25 시험 출장이
// 기본 기간(09.01~11.01) 밖이라 삭제·저장 확인에서 "목록에서 행을 찾지 못함"(탐침으로 기간을 넓히면 1행 보임 확인)
async function searchList(page, around) {
  const d = String(around || '').trim();
  if (/^\d{4}\.\d{2}\.\d{2}$/.test(d)) {
    const fr = await page.locator('#CP1_dapFr_dt_dateTextBox').inputValue().catch(() => '');
    const to = await page.locator('#CP1_dapTo_dt_dateTextBox').inputValue().catch(() => '');
    if (fr && d < fr) await page.fill('#CP1_dapFr_dt_dateTextBox', d);
    if (to && d > to) await page.fill('#CP1_dapTo_dt_dateTextBox', d);
  }
  await page.click('#CP1_tbarSch_Search').catch(() => {});
  await page.waitForTimeout(2000);
}

// ── 소속검색 팝업(CPopSosogSearch)으로 부서 지정 — 접수부서(_011)·예산부서(_012)·집행부서(_013) 공용 [13·15차] ──
async function setSosog(context, page, prefix, keyword, label, onLog) {
  onLog(`${label} 지정: ${keyword} (소속검색 팝업)`);
  const [pop] = await Promise.all([
    context.waitForEvent('page', { timeout: 15000 }),
    page.click(`#${prefix}_btnSosogSearch`),
  ]);
  try { await pop.waitForLoadState('domcontentloaded'); await pop.locator('#CP1_txtKeyword').waitFor({ state: 'visible', timeout: 15000 }); }
  catch (e) {
    // 팝업이 바로 닫힌 경우: 부모 필드에 값이 이미 들어갔으면 그대로 사용
    await page.waitForTimeout(1200);
    const cur = await page.evaluate((id) => document.getElementById(id)?.value ?? '', `${prefix}_txtSosog_Nm`);
    if (cur.includes(keyword)) return cur;
    throw e;
  }
  await pop.fill('#CP1_txtKeyword', keyword);
  await pop.click('#CP1_tbarBtn_Search');
  await pop.waitForTimeout(1500);
  const row = pop.locator('tr').filter({ hasText: keyword }).first();
  if (!(await row.count())) { await pop.close().catch(() => {}); throw new Error(`소속검색에서 "${keyword}" 미검색`); }
  await Promise.all([
    pop.waitForEvent('close', { timeout: 15000 }).catch(() => {}),
    row.locator('a').first().click(),
  ]);
  await page.waitForTimeout(1200);
  const applied = await page.evaluate((id) => document.getElementById(id)?.value ?? '', `${prefix}_txtSosog_Nm`);
  if (!applied.includes(keyword)) throw new Error(`${label} 미반영 (현재 "${applied}")`);
  return applied;
}
async function setJeopsuDept(context, page, keyword, onLog) {
  return setSosog(context, page, 'CP1_COM_Sosog_Search_011', keyword, '접수부서', onLog);
}

// ── 출장예산 탭 (기본정보 저장 후) — 정찰 §5·§5-1 순서 그대로 ──────────────
//  plan.budgetDept(예산부서 키워드) 없으면 건너뜀. hoegyeGb: '등록금'|'비등록금'|... (없으면 총무인사팀=등록금, 그 외 비등록금부터 시도 후 등록금)
//  semog: 세목명 키워드 (기본: 국외면 '국외여비', 아니면 '직원 국내여비'). sanchul: 산출근거 적요 키워드 (기본: 첫 기존 행)
async function setBudgetTab(context, page, plan, { onLog, dialogs }) {
  const dept = plan.budgetDept;
  if (!dept) return { skipped: true, reason: '예산부서 미지정' };
  const isForeign = /국외|해외|미국|일본|중국|유럽|영국|프랑스|독일|캐나다|호주|베트남|싱가포르|대만|태국|필리핀/.test(`${plan.region} ${plan.purpose}`);
  const semogKw = plan.semog || (isForeign ? '국외여비' : '직원 국내여비');
  const gwamogKw = plan.gwamog || '4221 여비교통비';
  const order = plan.hoegyeGb ? [plan.hoegyeGb] : (/총무인사팀/.test(dept) ? ['등록금', '비등록금'] : ['비등록금', '등록금']);
  onLog('출장예산 탭 진입');
  await page.click('#CP1_btnTabYesan');
  await page.waitForTimeout(2500);
  await page.locator('#CP1_btnGyejeong').waitFor({ state: 'visible', timeout: 15000 });
  // 이미 같은 부서가 들어 있으면(재입력·재시도) 소속검색을 생략 — 팝업이 즉시 닫히며 오류가 나는 경우가 있음
  let yesanDept = (await page.evaluate(() => document.getElementById('CP1_COM_Sosog_Search_012_txtSosog_Nm')?.value ?? '')) || '';
  if (!yesanDept.includes(dept)) yesanDept = await setSosog(context, page, 'CP1_COM_Sosog_Search_012', dept, '예산부서', onLog);
  else onLog(`예산부서 이미 ${yesanDept}`);
  const jipDept = (await page.evaluate(() => document.getElementById('CP1_COM_Sosog_Search_013_txtSosog_Nm')?.value ?? '')) || '';
  if (!jipDept.includes(dept)) await setSosog(context, page, 'CP1_COM_Sosog_Search_013', dept, '집행부서', onLog).catch((e) => onLog(`집행부서 지정 생략: ${e.message}`));
  let picked = null; const tried = [];
  for (const hoegye of order) {
    onLog(`회계구분 = ${hoegye}`);
    await page.selectOption('#CP1_ddlHoegye_Gb', { label: hoegye });
    await page.waitForTimeout(1500);
    // 계정과목·세목 (팝업 CPopYesanGyejeongSearch — 키워드 필터가 안 먹어 전체 트리에서 행을 찾는다)
    const [pop] = await Promise.all([context.waitForEvent('page', { timeout: 15000 }), page.click('#CP1_btnGyejeong')]);
    await pop.waitForLoadState('domcontentloaded');
    await pop.locator('#CP1_grdView1').waitFor({ state: 'attached', timeout: 15000 });
    const gRow = pop.locator('#CP1_grdView1 tr').filter({ hasText: gwamogKw }).first();
    if (!(await gRow.count())) { await pop.close().catch(() => {}); throw new Error(`계정과목 "${gwamogKw}" 행을 찾지 못함`); }
    await gRow.locator('a').last().click();
    await pop.waitForTimeout(1800);
    const sRow = pop.locator('#CP1_grdView3 tr').filter({ hasText: semogKw }).first();
    if (!(await sRow.count())) {
      const semogs = await pop.evaluate(() => [...document.querySelectorAll('#CP1_grdView3 tr')].map((tr) => tr.innerText.replace(/\s+/g, ' ').trim()).slice(1));
      await pop.close().catch(() => {});
      throw new Error(`세목 "${semogKw}" 없음 — 가능: ${semogs.join(' / ')}`);
    }
    await Promise.all([pop.waitForEvent('close', { timeout: 15000 }).catch(() => {}), sRow.locator('a').last().click()]);
    await page.waitForTimeout(1500);
    const gw = await page.evaluate(() => ({ g: document.getElementById('CP1_txtGwamogCd')?.value, gn: document.getElementById('CP1_txtGwamogNm')?.value, s: document.getElementById('CP1_txtSemogCd')?.value, sn: document.getElementById('CP1_txtSemogNm')?.value }));
    if (!gw.g) throw new Error('계정과목이 부모 화면에 반영되지 않음');
    onLog(`계정과목 ${gw.g} ${gw.gn} / 세목 ${gw.s} ${gw.sn}`);
    // 산출근거 팝업 — 직후엔 "000 신규"만 보이는 현상이 있어 단위사업 검색 버튼으로 포스트백을 한 번 유도한 뒤 연다 (§5-1 5)
    let rows = [];
    // 단위사업: [단위사업 검색] 버튼은 팝업 없이 포스트백으로 단위사업(예: 001 총무)을 자동 채운다 — 채워질 때까지 확인 (세목 선택 직후엔 클릭이 묻힘)
    await page.waitForTimeout(2500);
    for (let k = 0; k < 3; k++) {
      const nudge = context.waitForEvent('page', { timeout: 2500 }).catch(() => null);
      await page.click('#CP1_btnDanweiSaeobSearch').catch(() => {});
      const np = await nudge; if (np) await np.close().catch(() => {});
      let danweiCd = '';
      for (let w = 0; w < 16 && !danweiCd; w++) { await page.waitForTimeout(500); danweiCd = await page.evaluate(() => document.getElementById('CP1_txtDanweiSaeobCd')?.value ?? '').catch(() => ''); }
      if (danweiCd) { onLog(`단위사업 ${danweiCd} ${await page.evaluate(() => document.getElementById('CP1_txtDanweiSaeobNm')?.value ?? '')}`); break; }
      onLog(`단위사업이 아직 비어 있음 — 재시도 ${k + 1}`);
    }
    for (let attempt = 0; attempt < 3 && !rows.some((r) => r.no !== '000'); attempt++) {
      if (attempt) { await page.click('#CP1_btnDanweiSaeobSearch').catch(() => {}); await page.waitForTimeout(3000); }
      const [sp] = await Promise.all([context.waitForEvent('page', { timeout: 15000 }), page.click('#CP1_btnId')]);
      await sp.waitForLoadState('domcontentloaded');
      await sp.locator('#CP1_grdCode').waitFor({ state: 'attached', timeout: 15000 });
      await sp.waitForTimeout(800);
      rows = await sp.evaluate(() => [...document.querySelectorAll('#CP1_grdCode tr')].map((tr, i) => ({ i, c: [...tr.cells].map((x) => (x.innerText || '').replace(/\s+/g, ' ').trim()) })).filter((r) => /^\d{3}$/.test(r.c[0] || '')).map((r) => ({ i: r.i, no: r.c[0], text: r.c[1] || '', amount: r.c[2] || '' })));
      const danwei = await page.evaluate(() => document.getElementById('CP1_txtDanweiSaeobCd')?.value ?? '');
      onLog(`산출근거 팝업 ${attempt + 1}회: 단위사업 "${danwei}" · P6=${(sp.url().match(/P6=([^&]*)/) || [])[1]} · 행 ${rows.map((r) => r.no).join(',')}`);
      const cands = rows.filter((r) => r.no !== '000' && (!plan.sanchul || r.text.includes(plan.sanchul)));
      if (cands.length) {
        const target = cands[0];
        const row = sp.locator('#CP1_grdCode tr').nth(target.i);
        const link = row.locator('a');
        await Promise.all([sp.waitForEvent('close', { timeout: 15000 }).catch(() => {}), (await link.count()) ? link.first().click() : row.locator('td').nth(1).click()]);
        await page.waitForTimeout(1500);
        const no = await page.evaluate(() => document.getElementById('CP1_txtSanchulNo')?.value ?? '');
        const jeogyo = await page.evaluate(() => document.getElementById('CP1_txtSanchulJeogyo')?.value ?? '');
        if (no) { picked = { hoegye, gwamog: `${gw.g} ${gw.gn}`, semog: `${gw.s} ${gw.sn}`, sanchulNo: no, sanchul: jeogyo || target.text, amount: target.amount, candidates: rows.filter((r) => r.no !== '000').map((r) => `${r.no} ${r.text} (${r.amount})`) }; break; }
      } else {
        await sp.close().catch(() => {});
        await page.waitForTimeout(1500);
      }
    }
    tried.push(`${hoegye}: ${rows.filter((r) => r.no !== '000').length}건`);
    if (picked) break;
    onLog(`${hoegye} 회계엔 "${semogKw}" 산출근거가 없음 (000 신규만)`);
  }
  if (!picked) return { skipped: false, ok: false, reason: `산출근거 없음 — 시도: ${tried.join(', ')}. 회계구분/세목을 바꾸거나 UWIN에서 직접 선택` };
  const fromIdx = dialogs.length;
  onLog(`출장예산 [저장] — ${picked.hoegye} ${picked.gwamog} ${picked.semog} · ${picked.sanchulNo} ${picked.sanchul}`);
  await page.click('#CP1_tbarBtn_Save');
  await page.waitForTimeout(3000);
  const msgs = dialogs.slice(fromIdx).map((d) => d.message);
  // 저장 반영 확인: 탭 재진입 후 산출근거번호가 남아 있는지
  await page.click('#CP1_btnTabYesan').catch(() => {});
  await page.waitForTimeout(2000);
  const after = await page.evaluate(() => ({ no: (document.getElementById('CP1_txtSanchulNo')?.value ?? '').trim(), g: (document.getElementById('CP1_txtGwamogCd')?.value ?? '').trim() }));
  const ok = !!after.no && after.no === String(picked.sanchulNo).trim();
  return { skipped: false, ok, ...picked, yesanDept, messages: msgs, reason: ok ? '' : `저장 후 확인 실패 (산출근거 ${after.no || '없음'}; 메시지: ${msgs.join(' | ')})` };
}

// 목록에서 같은 출장명 + 시작일의 '출장작성' 건을 찾아 연다 (중복 저장 방지·저장 검증용). 찾으면 상세로 진입한 상태로 신청번호를 돌려준다
async function findExisting(page, plan, onLog) {
  await openList(page, onLog);
  await searchList(page, plan.frDate);
  const rows = page.locator('tr').filter({ hasText: plan.purpose });
  const n = await rows.count();
  for (let i = 0; i < n; i++) {
    const txt = (await rows.nth(i).innerText().catch(() => '')).replace(/\s+/g, ' ');
    if (!txt.includes(plan.frDate)) continue;
    await rows.nth(i).locator('a').first().click();
    await page.locator('#CP1_tbarBtn_Save').waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForTimeout(1200);
    const sincheongNo = await page.evaluate(() => document.getElementById('CP1_txtSincheong_No')?.value ?? '');
    const state = await page.evaluate(() => document.getElementById('CP1_ddlJinhaeng_Gb')?.selectedOptions?.[0]?.text ?? '');
    if (sincheongNo && (!state || state === '출장작성')) return { sincheongNo, state };
    await openList(page, onLog); await searchList(page, plan.frDate);
  }
  return null;
}

// ── 저장 흐름 ────────────────────────────────────────────────
/** 저장('출장작성')까지. opts.dryRun이면 기본정보·접수부서까지 채우고 [저장] 직전에 멈춘다(UWIN에 쓰지 않음).
 *  출장자·예산 탭은 저장된 건에서만 열리므로 dryRun으로는 볼 수 없다. */
export async function saveChuljang(env, plan, opts = {}) {
  const { context, dialogs } = env;
  const onLog = env.onLog || (() => {});
  let page = null;
  try {
    page = await context.newPage();
    await ensureLogin(page, { onLog });
    // 같은 출장명·시작일의 '출장작성' 건이 이미 있으면 새로 만들지 않고 그 건을 사용 (세션 끊김 재시도 시 중복 방지)
    const dup = await findExisting(page, plan, onLog).catch(() => null);
    if (dup && opts.dryRun) return { dryRun: true, reused: true, sincheongNo: dup.sincheongNo, state: dup.state || '출장작성' };
    if (dup) {
      onLog(`동일 건 발견 — 신청번호 ${dup.sincheongNo} 재사용 (새로 저장하지 않음)`);
      let travelers = { results: [], gridRows: 0 };
      try { travelers = await registerTravelers(context, page, plan, { onLog, dialogs }); } catch (e) { travelers = { results: [{ name: '(출장자 등록)', ok: false, reason: String(e.message).split('\n')[0] }], gridRows: 0 }; }
      let budget = { skipped: true, reason: '예산부서 미지정' };
      try { budget = await setBudgetTab(context, page, plan, { onLog, dialogs }); } catch (e) { budget = { skipped: false, ok: false, reason: String(e.message).split('\n')[0] }; }
      return { sincheongNo: dup.sincheongNo, state: dup.state || '출장작성', jeopsuDept: plan.jeopsuDept, messages: ['이미 저장된 동일 건 사용'], travelers, budget, reused: true };
    }
    await openList(page, onLog);

    onLog('신청 폼 진입 ([추가] → CAC27U)');
    await page.click('#CP1_tbarBtn_New');
    await page.locator('#CP1_tbarBtn_Save').waitFor({ state: 'visible', timeout: 15000 });

    onLog('폼 입력');
    await page.fill('#CP1_txtjiyeog_nm', plan.region);
    if (plan.gyeongyuji) await page.fill('#CP1_txtGyeongyuji', plan.gyeongyuji);
    if (plan.gigwan) await page.fill('#CP1_txtGigwan', plan.gigwan);
    await page.fill('#CP1_txtMogjeog', plan.purpose);
    await page.selectOption('#CP1_ddlChuljang_gb', { label: plan.chuljangGb });
    if (plan.gyoyugGb) { // 교육출장일 때만 enabled [14차]
      await page.waitForTimeout(800);
      await page.selectOption('#CP1_ddlGyoyug_gb', { label: plan.gyoyugGb });
    }
    await page.fill('#CP1_dapFr_dt_dateTextBox', plan.frDate);
    await page.fill('#CP1_dapTo_dt_dateTextBox', plan.toDate);
    await page.selectOption('#CP1_ddlFr_tm', plan.frTime);
    await page.selectOption('#CP1_ddlTo_tm', plan.toTime);
    if (plan.rem) await page.fill('#CP1_txtRem', String(plan.rem));
    const jeopsuDept = await setJeopsuDept(context, page, plan.jeopsuDept, onLog);

    // 날짜 필드는 시작일 변경 포스트백과 경합해 지워질 수 있음 [13차 정찰] — 저장 직전 재검증
    const expect = {
      '#CP1_txtjiyeog_nm': plan.region, '#CP1_txtMogjeog': plan.purpose, '#CP1_txtGigwan': plan.gigwan,
      '#CP1_dapFr_dt_dateTextBox': plan.frDate, '#CP1_dapTo_dt_dateTextBox': plan.toDate,
    };
    for (let pass = 0; pass < 3; pass++) {
      let dirty = false;
      for (const [sel, want] of Object.entries(expect)) {
        const cur = await page.locator(sel).inputValue().catch(() => '');
        if (cur !== want) {
          onLog(`필드 재입력 ${sel} ("${cur}" → "${want}")`);
          await page.fill(sel, want);
          dirty = true;
        }
      }
      if (!dirty) break;
      await page.waitForTimeout(1000);
    }

    if (opts.dryRun) {
      const filled = {};
      for (const [sel, want] of Object.entries(expect)) filled[sel] = (await page.locator(sel).inputValue().catch(() => '')) === want;
      onLog('dryRun — [저장] 직전에 멈춤 (UWIN에 쓰지 않음)');
      return { dryRun: true, filled, jeopsuDept, allFilled: Object.values(filled).every(Boolean) };
    }
    const fromIdx = dialogs.length;
    onLog('[저장] 클릭 (출장작성 상태까지 — 제출 아님)');
    await page.click('#CP1_tbarBtn_Save');
    await page.waitForTimeout(4000);
    const messages = dialogs.slice(fromIdx).map((d) => d.message);
    let sincheongNo = await page.evaluate(() => document.getElementById('CP1_txtSincheong_No')?.value ?? '').catch(() => '');
    let state = await page.evaluate(() => document.getElementById('CP1_ddlJinhaeng_Gb')?.selectedOptions?.[0]?.text ?? '').catch(() => '');
    if (!sincheongNo) {
      // 저장 응답 화면이 비어도(세션 만료 등) 실제로는 저장됐을 수 있다 — 목록에서 확인해 있으면 그 건을 쓴다
      onLog('저장 응답 화면에 신청번호 없음 — 목록에서 저장 여부 확인');
      const found = await findExisting(page, plan, onLog).catch(() => null);
      if (found) { sincheongNo = found.sincheongNo; state = found.state || '출장작성'; onLog(`목록에서 확인 — 신청번호 ${sincheongNo}`); }
    }
    if (!sincheongNo) {
      const where = page.url().slice(0, 120);
      const body = await page.evaluate(() => (document.body?.innerText || '').replace(/\s+/g, ' ').slice(0, 200)).catch(() => '');
      const kicked = /idPwLogin|s\.ulsan\.ac\.kr|login/i.test(where) || /중복|로그인|세션/.test(body);
      throw new Error(`저장 실패 — 신청번호 미발급 (메시지: ${messages.join(' | ') || '없음'}; 현재 위치 ${where || '(빈 페이지)'}${body ? `; 화면: ${body}` : ''})${kicked ? ' — UWIN 세션이 끊긴 것으로 보입니다(다른 브라우저에서 같은 계정으로 로그인하면 자동화 세션이 밀려날 수 있음). 다시 시도하면 로그인 창이 뜹니다.' : ''}`);
    }
    onLog(`저장 완료 — 신청번호 ${sincheongNo} (${state})`);
    // 출장자 탭: 본인 + 동행 (기본정보 저장 후에만 가능). 개별 실패는 결과로만 돌려주고 저장 자체는 유지
    let travelers = { results: [], gridRows: 0 };
    try { travelers = await registerTravelers(context, page, plan, { onLog, dialogs }); }
    catch (e) { onLog(`출장자 등록 중단: ${e.message}`); travelers = { results: [{ name: '(출장자 등록)', ok: false, reason: String(e.message).split('\n')[0] }], gridRows: 0 }; }
    let budget = { skipped: true, reason: '예산부서 미지정' };
    try { budget = await setBudgetTab(context, page, plan, { onLog, dialogs }); }
    catch (e) { onLog(`출장예산 입력 중단: ${e.message}`); budget = { skipped: false, ok: false, reason: String(e.message).split('\n')[0] }; }
    return { sincheongNo, state, jeopsuDept, messages, travelers, budget };
  } catch (error) {
    error.screenshot = await saveFailureShot(page, 'chuljang-save');
    throw error;
  } finally {
    await page?.close().catch(() => {});
  }
}

// ── 삭제 흐름 (출장명 텍스트로 행 식별 — 목록에 신청번호 비노출) ──
export async function deleteChuljang(env, matchText, frDate) { // frDate(선택): 목록 기간을 그 날이 들어가게 — 없으면 화면 기본 기간
  const { context, dialogs } = env;
  const onLog = env.onLog || (() => {});
  let page = null;
  try {
    page = await context.newPage();
    await ensureLogin(page, { onLog });
    await openList(page, onLog);
    await searchList(page, frDate);

    const rows = page.locator('tr').filter({ hasText: matchText });
    const n = await rows.count();
    if (!n) throw new Error(`목록에서 "${matchText}" 행을 찾지 못함`);
    if (n > 1) throw new Error(`"${matchText}" 행이 ${n}건 — 고유한 출장명으로 다시 지정`);

    onLog('행 재진입 (출장시작일 앵커)');
    await rows.first().locator('a').first().click();
    await page.locator('#CP1_tbarPrc_Etc1').waitFor({ state: 'visible', timeout: 15000 });
    const sincheongNo = await page.evaluate(() => document.getElementById('CP1_txtSincheong_No')?.value ?? '');
    const state = await page.evaluate(() => document.getElementById('CP1_ddlJinhaeng_Gb')?.selectedOptions?.[0]?.text ?? '');
    if (state && state !== '출장작성') throw new Error(`진행상태 "${state}" — '출장작성'만 삭제 (제출된 신청은 화면에서 직접 처리)`);

    const fromIdx = dialogs.length;
    onLog(`[출장내역삭제] 클릭 (신청번호 ${sincheongNo})`);
    await page.click('#CP1_tbarPrc_Etc1');
    await page.waitForTimeout(4000);

    await openList(page, onLog);
    await searchList(page, frDate);
    const remains = await page.locator('tr').filter({ hasText: matchText }).count();
    const messages = dialogs.slice(fromIdx).map((d) => d.message);
    if (remains > 0) throw new Error(`삭제 후에도 목록에 남아 있음 (메시지: ${messages.join(' | ')})`);
    onLog('삭제 확인 완료');
    return { deleted: sincheongNo || matchText, messages };
  } catch (error) {
    error.screenshot = await saveFailureShot(page, 'chuljang-delete');
    throw error;
  } finally {
    await page?.close().catch(() => {});
  }
}

// ── CLI 래퍼 ─────────────────────────────────────────────────
export async function runSaveChuljang(jsonPath, { onLog = () => {} } = {}) {
  const t0 = Date.now();
  const plan = loadPlan(jsonPath);
  const { browser, context, dialogs } = await launch();
  try {
    const r = await saveChuljang({ context, dialogs, onLog }, plan);
    emitResult({ ok: true, ...r, ms: Date.now() - t0 });
    await browser.close();
    process.exit(0);
  } catch (error) {
    await failExit({ name: 'chuljang-save', error, dialogs });
  } finally {
    await browser.close().catch(() => {});
  }
}

export async function runDeleteChuljang(matchText, { onLog = () => {} } = {}) {
  const t0 = Date.now();
  const { browser, context, dialogs } = await launch();
  try {
    const r = await deleteChuljang({ context, dialogs, onLog }, matchText);
    emitResult({ ok: true, ...r, ms: Date.now() - t0 });
    await browser.close();
    process.exit(0);
  } catch (error) {
    await failExit({ name: 'chuljang-delete', error, dialogs });
  } finally {
    await browser.close().catch(() => {});
  }
}
