// ─────────────────────────────────────────────────────────────
//  지식재산권신고 (EDE26A 목록 / EDE26U 신고 폼) 결정적 플로우
//  셀렉터·함정: docs/recon-uwin.md 15차 정찰 (2026-11-15)
//
//  화면 안내(EDE26A): 1. 기술소개서 작성 → 2. UWIN 원스탑 입력(기본정보·발명자정보(필수)·연구정보)
//  → 3. 발명신고서·양도증 출력 후 서명·날인 → 4. 산학협력단에 제출.
//  ADR-0006: 자동화는 기본정보 [저장](작성 상태)까지. [발명신고](CP1_btnSingo)는 제출이므로
//  이 파일에서 절대 누르지 않는다 — 신고·서명·양도증 제출은 사람.
// ─────────────────────────────────────────────────────────────
import fs from 'node:fs';
import { launch, ensureLogin, saveFailureShot, emitResult, failExit } from './uwin.js';

const BASE = 'https://uwin.ulsan.ac.kr';
export const LIST_URL = BASE + '/GEFF/CORP/E/EDE26A.aspx?&gubun=H&UWIN_CD=A&SYSTEM_CD=K&seq=1&pid=ZZEDE26A&IS_ADMIN=1';
// 원스탑(A계열) 진입 튕김 복구용 경유지 [12·14차 정찰]
const DETOUR_URL = BASE + '/GEFF/PSNL/C/CAC27G.aspx?&UWIN_CD=A&SYSTEM_CD=C&seq=1&pid=AACAC27G&IS_ADMIN=1';

const BACKGROUND = {
  국책과제: 'CP1_chkGugchaegYn', 개인관심: 'CP1_chkGaeinYn', 학위논문: 'CP1_chkNonmunYn',
  기업수요: 'CP1_chkDaeeungYn', 민간수탁: 'CP1_chkMinganYn',
};
const COUNTRY = { 대한민국: 'CP1_chkKor', 미국: 'CP1_chkUsa', 일본: 'CP1_chkJpn', 중국: 'CP1_chkCna', 유럽: 'CP1_chkEu' };
const GISUL_GB = ['특허', '실용신안', '디자인', '상표', '프로그램', 'Know-How'];

// ── plan 검증 ────────────────────────────────────────────────
//  {
//    korNm, engNm,                       발명명칭(국문·영문)
//    gisulGb: '프로그램', bunya: 'IT',   신고구분-분야
//    background: ['국책과제'],            발명신고배경
//    research: true,                      연구정보 있음/없음
//    tech: ['에너지/자원','신재생에너지','풍력'],   산업기술분류 대·중·소
//    ntb: ['에너지ㆍ자원','신ㆍ재생에너지'], gaebal: '응용연구',   NTB 기술구분·단계
//    trl: ['S/W','4.'],                   TRL 분야·단계 (옵션 글자 일부로 지정 가능)
//    countries: ['대한민국'], jaewon: '대학지원'(선택), jiwonSosog: '산학협력단',
//    yoyag: '기술요약',
//    introFile: '/절대/경로/기술소개서.pdf'   ← 서버가 저장 때 요구(alert "기술소개서 파일을 등록해주세요."), 10MB 이하
//  }
export function validatePlan(plan) {
  const e = [];
  for (const k of ['korNm', 'engNm', 'gisulGb', 'bunya', 'jiwonSosog', 'yoyag']) if (!plan[k] || !String(plan[k]).trim()) e.push(`${k} 누락`);
  if (plan.gisulGb && !GISUL_GB.includes(plan.gisulGb)) e.push(`gisulGb는 ${GISUL_GB.join('/')} 중 하나`);
  if (!Array.isArray(plan.background) || !plan.background.length) e.push('background(발명신고배경) 1개 이상');
  else for (const b of plan.background) if (!BACKGROUND[b]) e.push(`background "${b}" — 가능: ${Object.keys(BACKGROUND).join('/')}`);
  if (typeof plan.research !== 'boolean') e.push('research(연구정보 있음 여부) true/false');
  if (!Array.isArray(plan.tech) || plan.tech.length !== 3) e.push('tech(산업기술분류) [대,중,소] 3개');
  if (!Array.isArray(plan.ntb) || plan.ntb.length !== 2) e.push('ntb(NTB 기술구분) [대,중] 2개');
  if (!plan.gaebal) e.push('gaebal(NTB 단계) 누락');
  if (!Array.isArray(plan.trl) || plan.trl.length !== 2) e.push('trl [분야, 단계] 2개');
  if (!Array.isArray(plan.countries) || !plan.countries.length) e.push('countries(출원희망국) 1개 이상');
  else for (const c of plan.countries) if (!COUNTRY[c]) e.push(`countries "${c}" — 가능: ${Object.keys(COUNTRY).join('/')}`);
  if (Buffer.byteLength(String(plan.korNm || '')) > 1000) e.push('korNm이 너무 김');
  if (!plan.introFile) e.push('introFile(기술소개서 파일 경로) 누락 — 저장 때 서버가 요구');
  else if (!fs.existsSync(plan.introFile)) e.push(`introFile 없음: ${plan.introFile}`);
  else if (fs.statSync(plan.introFile).size > 10 * 1024 * 1024) e.push('introFile이 10MB 초과');
  if (e.length) throw new Error(`plan 오류: ${e.join(' / ')}`);
  return plan;
}

export function loadPlan(jsonPath) {
  return validatePlan(JSON.parse(fs.readFileSync(jsonPath, 'utf8')));
}

/** 확정 요약(사람이 읽는 형태) — MCP prepare와 CLI가 같이 쓴다 */
export function summarize(plan) {
  return [
    '## 지식재산권신고 확정 요약 (기본정보 탭)',
    `- 발명명칭(국문): ${plan.korNm}`,
    `- 발명명칭(영문): ${plan.engNm}`,
    `- 신고구분-분야: ${plan.gisulGb} - ${plan.bunya}`,
    `- 발명신고배경: ${plan.background.join(', ')} · 연구정보: ${plan.research ? '있음' : '없음'}`,
    `- 산업기술분류: ${plan.tech.join(' > ')}`,
    `- NTB 기술구분: ${plan.ntb.join(' > ')} · 단계: ${plan.gaebal}`,
    `- TRL: ${plan.trl[0]} · ${plan.trl[1]}`,
    `- 출원희망국: ${plan.countries.join(', ')} · 비용구분: ${plan.jaewon || '(비움)'} · 교내지원기관: ${plan.jiwonSosog}`,
    `- 출원인: 울산대학교 산학협력단(화면 기본값)`,
    `- 기술소개서 첨부: ${plan.introFile.split(/[\\/]/).pop()} (${Math.round(fs.statSync(plan.introFile).size / 1024)} KB)`,
    `- 기술요약(${plan.yoyag.length}자): ${plan.yoyag}`,
    '- 저장은 기본정보 [저장]까지(작성 상태). [발명신고] 제출, 발명신고서·양도증 서명은 사용자가 직접.',
  ].join('\n');
}

// ── 화면 진입 ────────────────────────────────────────────────
async function openList(page, onLog) {
  for (let i = 0; i < 4; i++) {
    await page.goto(LIST_URL, { waitUntil: 'domcontentloaded', timeout: 40000 }).catch(() => {});
    await page.waitForTimeout(3000);
    if (await page.locator('#CP1_ExToolBar1_New').count()) return;
    onLog(`목록 진입 튕김(${page.url().slice(0, 55)}) — A계열 경유 후 재시도 ${i + 1}`);
    await page.goto(DETOUR_URL, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(2500);
  }
  throw new Error('지식재산권신고(EDE26A) 진입 실패 — 셸로 계속 튕김');
}

/** 첫 클릭 = 본인 신고 목록 조회(버튼이 [추가]로 바뀜), 두 번째 클릭 = 새 창 EDE26U(rowstate=C) [15차 정찰] */
async function openNewForm(context, page, onLog) {
  await page.click('#CP1_ExToolBar1_New');
  await page.waitForTimeout(4000);
  onLog('신고 폼 열기 ([추가] → 새 창 EDE26U)');
  const [form] = await Promise.all([
    context.waitForEvent('page', { timeout: 20000 }),
    page.click('#CP1_ExToolBar1_New'),
  ]);
  await form.waitForLoadState('domcontentloaded');
  await form.locator('#CP1_txtKorNm').waitFor({ state: 'visible', timeout: 20000 });
  return form;
}

// ── 입력 헬퍼 ────────────────────────────────────────────────
/** 옵션 글자로 고른다: 완전 일치 → 앞부분 일치 → 포함. 못 찾으면 가능한 목록과 함께 오류. */
async function optionValue(form, sel, want, label) {
  const opts = await form.$$eval(`${sel} option`, (os) => os.map((o) => ({ v: o.value, t: o.text.trim() })));
  const w = String(want).trim();
  const hit = opts.find((o) => o.t === w) || opts.find((o) => o.v && o.t.startsWith(w)) || opts.find((o) => o.v && o.t.includes(w));
  if (!hit) throw new Error(`${label} "${w}" 옵션 없음 — 가능: ${opts.filter((o) => o.v).map((o) => o.t).join(', ')}`);
  return hit;
}

/** select 선택. postback이면 페이지가 다시 그려질 때까지 기다린다. */
async function pick(form, sel, want, label, { postback = false } = {}) {
  const hit = await optionValue(form, sel, want, label);
  if (postback) {
    await Promise.all([
      form.waitForNavigation({ timeout: 20000 }).catch(() => {}),
      form.selectOption(sel, hit.v),
    ]);
    await form.waitForTimeout(1500);
  } else {
    await form.selectOption(sel, hit.v);
  }
  return hit.t;
}

/** CPop 표준 검색 팝업(PopSosogSearch 등): 키워드 → 조회 → 결과 행 앵커. 1건이면 자동 선택 후 닫힐 수 있다. */
async function pickFromPopup(context, form, openSelector, keyword, label, onLog, { exactCell = null, cellIncludes = null, unique = false } = {}) {
  onLog(`${label} 검색 팝업: "${keyword}"`);
  const [pop] = await Promise.all([context.waitForEvent('page', { timeout: 15000 }), form.click(openSelector)]);
  await pop.waitForLoadState('domcontentloaded');
  await pop.locator('#CP1_txtKeyword').waitFor({ state: 'visible', timeout: 15000 });
  await pop.fill('#CP1_txtKeyword', keyword);
  await pop.click('#CP1_tbarBtn_Search').catch(() => {});
  await pop.waitForTimeout(2000).catch(() => {});
  if (pop.isClosed()) { await form.waitForTimeout(1200); return keyword; }
  const rows = pop.locator('#CP1_grdView tr').filter({ hasText: keyword });
  const n = await rows.count();
  if (!n) { await pop.close().catch(() => {}); throw new Error(`${label} 검색에서 "${keyword}" 미검색`); }
  // 여러 건이면 셀 글자가 exactCell(없으면 키워드)과 똑같은 행을 고른다. exactCell을 줬는데 없으면 오류(엉뚱한 행 선택 방지)
  //  cellIncludes: 어떤 셀이든 그 글자를 포함하는 행만(동명이인을 소속으로 가름). unique면 남은 행이 꼭 1건이어야 한다
  const want = exactCell || keyword;
  const hits = [];
  for (let i = 0; i < n; i++) {
    const cells = (await rows.nth(i).locator('td').allInnerTexts()).map((c) => c.trim());
    if (!cells.some((c) => c === want)) continue;
    if (cellIncludes && !cells.some((c) => c.includes(cellIncludes))) continue;
    hits.push(rows.nth(i));
  }
  if (unique && hits.length > 1) { await pop.close().catch(() => {}); throw new Error(`${label} 검색 결과 조건에 맞는 행이 ${hits.length}건 — 소속(sosog)으로 좁혀 주세요`); }
  let row = hits[0] || (exactCell || cellIncludes || unique ? null : rows.first());
  if (!row) { await pop.close().catch(() => {}); throw new Error(`${label} 검색 결과 ${n}건 중 지정한 행이 없음`); }
  const rowText = (await row.innerText()).replace(/\s+/g, ' ').trim();
  const closed = pop.waitForEvent('close', { timeout: 15000 }).then(() => true).catch(() => false);
  try { await row.locator('a').first().click({ timeout: 5000 }); } catch { if (!pop.isClosed()) await row.click().catch(() => {}); }
  await closed;
  await form.waitForTimeout(1200);
  return rowText;
}

async function readBack(form) {
  return form.evaluate(() => {
    const v = (id) => document.getElementById(id);
    const sel = (id) => { const s = v(id); return s && s.selectedIndex >= 0 ? s.options[s.selectedIndex].text.trim() : ''; };
    return {
      shincheongNo: v('CP1_txtShincheongNo')?.value || '',
      gwanliNo: v('CP1_txtGwanliNo')?.value || '',
      korNm: v('CP1_txtKorNm')?.value || '', engNm: v('CP1_txtEngNm')?.value || '',
      gisulGb: sel('CP1_ddlGisulGb'), bunya: sel('CP1_ddlShingisulGb'),
      tech: [sel('CP1_ddlTechDaeCd'), sel('CP1_ddlTechJungCd'), sel('CP1_ddlTechSoCd')],
      ntb: [sel('CP1_ddlDaebunlyuGb'), sel('CP1_ddlJungbunlyuGb')], gaebal: sel('CP1_ddlGaebalGb'),
      trl: [sel('CP1_ddlSaneobGb'), sel('CP1_ddlTRLGb')],
      jaewon: sel('CP1_ddlJaewonGb'), jiwonSosog: v('CP1_txtSosogNm')?.value || '',
      chulwonin: v('CP1_txtChulwonin')?.value || '',
      research: v('CP1_rbtnYeongujeongboYn_0')?.checked ? true : v('CP1_rbtnYeongujeongboYn_1')?.checked ? false : null,
      yoyagLen: (v('CP1_txtYoyag')?.value || '').length,
    };
  });
}

// ── 기본정보 탭 채우기 ───────────────────────────────────────
async function fillBasic(context, form, plan, onLog) {
  // postback을 일으키는 칸을 먼저 (다시 그려지면서 앞서 넣은 글이 지워지는 경합을 피한다 — 13차 정찰 교훈)
  onLog('산업기술분류·NTB·비용구분 선택 (선택마다 화면이 다시 그려짐)');
  await pick(form, '#CP1_ddlTechDaeCd', plan.tech[0], '산업기술분류 대분류', { postback: true });
  await pick(form, '#CP1_ddlTechJungCd', plan.tech[1], '산업기술분류 중분류', { postback: true });
  await pick(form, '#CP1_ddlTechSoCd', plan.tech[2], '산업기술분류 소분류');
  await pick(form, '#CP1_ddlDaebunlyuGb', plan.ntb[0], 'NTB 대분류', { postback: true });
  await pick(form, '#CP1_ddlJungbunlyuGb', plan.ntb[1], 'NTB 중분류');
  if (plan.jaewon) await pick(form, '#CP1_ddlJaewonGb', plan.jaewon, '비용구분', { postback: true });

  onLog('나머지 선택·체크');
  await pick(form, '#CP1_ddlGisulGb', plan.gisulGb, '신고구분');
  await pick(form, '#CP1_ddlShingisulGb', plan.bunya, '분야');
  await pick(form, '#CP1_ddlGaebalGb', plan.gaebal, 'NTB 단계');
  await pick(form, '#CP1_ddlSaneobGb', plan.trl[0], 'TRL 분야');
  await pick(form, '#CP1_ddlTRLGb', plan.trl[1], 'TRL 단계');
  for (const b of plan.background) await form.check('#' + BACKGROUND[b]);
  for (const c of plan.countries) await form.check('#' + COUNTRY[c]);
  await form.check(plan.research ? '#CP1_rbtnYeongujeongboYn_0' : '#CP1_rbtnYeongujeongboYn_1');

  const sosog = await pickFromPopup(context, form, '#CP1_btnSosogCd', plan.jiwonSosog, '교내지원기관', onLog);

  onLog('명칭·기술요약 입력');
  await form.fill('#CP1_txtKorNm', plan.korNm);
  await form.fill('#CP1_txtEngNm', plan.engNm);
  await form.fill('#CP1_txtYoyag', plan.yoyag);

  // 재검증 — 글이 지워졌으면 다시 넣는다
  let back = await readBack(form);
  if (back.korNm !== plan.korNm) await form.fill('#CP1_txtKorNm', plan.korNm);
  if (back.engNm !== plan.engNm) await form.fill('#CP1_txtEngNm', plan.engNm);
  if (back.yoyagLen !== plan.yoyag.length) await form.fill('#CP1_txtYoyag', plan.yoyag);
  back = await readBack(form);
  const miss = [];
  if (back.korNm !== plan.korNm) miss.push('발명명칭(국문)');
  if (back.engNm !== plan.engNm) miss.push('발명명칭(영문)');
  if (back.yoyagLen !== plan.yoyag.length) miss.push('기술요약');
  if (!back.jiwonSosog) miss.push('교내지원기관');
  if (!back.chulwonin) miss.push('출원인(화면 기본값 없음)');
  if (back.tech.some((t) => !t)) miss.push('산업기술분류');
  if (back.research !== plan.research) miss.push('연구정보');
  if (miss.length) throw new Error(`입력 미반영: ${miss.join(', ')}`);

  // 첨부는 postback이 다 끝난 뒤에 넣는다(다시 그려지면 file input이 비워짐). 폼이 multipart라 [저장] 때 함께 올라간다 [15차 정찰]
  onLog('기술소개서 파일 지정');
  await form.setInputFiles('#CP1_AAA26U1_ffdUploadFile', plan.introFile);
  const picked = await form.$eval('#CP1_AAA26U1_ffdUploadFile', (f) => f.files.length);
  if (!picked) throw new Error('기술소개서 파일 지정 실패');
  return { ...back, sosogRow: sosog };
}

// ── 신고(작성) 흐름 ──────────────────────────────────────────
/** dryRun이면 저장하지 않고 채운 값만 읽어 돌려준다 (창을 닫으면 서버에 아무것도 남지 않음). */
export async function saveJisik(env, plan, { dryRun = false } = {}) {
  const { context, dialogs } = env;
  const onLog = env.onLog || (() => {});
  let page = null;
  let form = null;
  try {
    page = await context.newPage();
    await ensureLogin(page, { onLog });
    await openList(page, onLog);
    form = await openNewForm(context, page, onLog);
    const filled = await fillBasic(context, form, plan, onLog);
    if (dryRun) {
      onLog('dryRun — 저장하지 않고 닫음');
      return { dryRun: true, filled };
    }
    const fromIdx = dialogs.length;
    onLog('[저장] 클릭 (작성 상태까지 — [발명신고] 제출 아님)');
    await Promise.all([
      form.waitForNavigation({ timeout: 30000 }).catch(() => {}),
      form.click('#CP1_btnSave'), // chkValue()의 confirm "저장하시겠습니까?"는 dialog 핸들러가 수락
    ]);
    await form.waitForTimeout(2500);
    const messages = dialogs.slice(fromIdx).map((d) => d.message);
    const back = await readBack(form);
    if (!back.shincheongNo) throw new Error(`저장 결과 미확인 — 신청번호 없음 (메시지: ${messages.join(' | ')})`);
    onLog(`저장 완료 — 신청번호 ${back.shincheongNo} / 관리번호 ${back.gwanliNo || '(미표시)'}`);
    return { shincheongNo: back.shincheongNo, gwanliNo: /\d/.test(back.gwanliNo) ? back.gwanliNo : null, filled: back, messages };
  } catch (error) {
    error.screenshot = await saveFailureShot(form && !form.isClosed() ? form : page, 'jisik-save');
    throw error;
  } finally {
    await form?.close().catch(() => {});
    await page?.close().catch(() => {});
  }
}

// ── 저장된 신고 열기 (목록 행 앵커 → 새 창 EDE26U rowstate=U) ─────
async function openSaved(context, page, shincheongNo, onLog) {
  await openList(page, onLog);
  await page.click('#CP1_ExToolBar1_New'); // 첫 클릭 = 본인 신고 목록 조회
  await page.waitForTimeout(4000);
  const link = page.locator('#CP1_grdView a, table a').filter({ hasText: new RegExp(`^\\s*${shincheongNo}\\s*$`) }).first();
  if (!(await link.count())) throw new Error(`목록에서 신청번호 ${shincheongNo}를 찾지 못함`);
  onLog(`신고 ${shincheongNo} 열기`);
  const [form] = await Promise.all([context.waitForEvent('page', { timeout: 20000 }), link.click()]);
  await form.waitForLoadState('domcontentloaded');
  await form.locator('#CP1_btnTab2').waitFor({ state: 'visible', timeout: 20000 });
  return form;
}

async function gotoTab(form, tabId) {
  await Promise.all([form.waitForNavigation({ timeout: 20000 }).catch(() => {}), form.click('#' + tabId)]);
  await form.waitForTimeout(1500);
}

async function gridRows(form) {
  return form.evaluate(() => {
    const g = document.getElementById('CP1_grdView');
    if (!g) return [];
    return [...g.rows].slice(1).map((r) => [...r.cells].map((c) => c.innerText.trim()))
      .filter((cells) => cells.length > 1); // '해당자료가 없습니다.' 한 칸 행 제외
  });
}

/**
 * 발명자정보·연구정보 탭 입력 (저장된 '작성' 건에만).
 *  extra = {
 *    inventor: { jibun: 100 },               교내 발명자 = 발명책임자 본인(사번 검색 팝업이 소속·전화·메일을 채움)
 *    inventors: [{ name, sosog, jibun }, { self: true, jibun }]   교내 발명자 여러 명(inventor 대신). 지분 합계 100.
 *      self는 발명책임자 본인(사번으로 행 고름). 다른 사람은 성명 + sosog(소속 글자 일부)로 꼭 1건만 맞아야 고른다(동명이인 방지).
 *      이미 같은 이름 행이 있으면 그 사람은 건너뛴다.
 *    research: { gwajeKeyword: '과제명 일부', gwajeNo: '교내 과제번호', giyeoRate: 100 }
 *      선택 칸: jugwan(주관기관 — 서버 필수, alert "주관기관 항목은 필수입력 항목입니다"), bucheo(부처명), jeongbuGwajeNo(정부과제번호), chamyeo(참여기업), jeonmun(연구전문기관)
 *      — 과제 검색 팝업은 과제명으로만 찾아진다(과제번호 검색 0건). 같은 과제가 연차별로 여러 행이라 gwajeNo가 같은 행을 고른다
 *  }
 *  이미 행이 있는 탭은 건너뛴다(중복 등록 방지). dryRun이면 채우기만 하고 저장하지 않는다.
 *  발명자·과제 행의 이름·연락처는 반환하지 않는다(행 수와 지분·기여율만).
 */
export function validateExtra(extra) {
  const e = [];
  const j = Number(extra?.inventor?.jibun);
  if (extra?.inventor && !(j > 0 && j <= 100)) e.push('inventor.jibun은 0 초과 100 이하');
  if (extra?.inventor && extra?.inventors) e.push('inventor와 inventors는 함께 쓸 수 없음');
  if (extra?.inventors) {
    const list = extra.inventors;
    if (!Array.isArray(list) || !list.length) e.push('inventors는 1명 이상 배열');
    else {
      list.forEach((v, i) => {
        const jj = Number(v?.jibun);
        if (!v?.self && !String(v?.name || '').trim()) e.push(`inventors[${i}].name 누락(본인은 self: true)`);
        if (!(jj > 0 && jj <= 100)) e.push(`inventors[${i}].jibun은 0 초과 100 이하`);
      });
      const sum = list.reduce((a, v) => a + Number(v?.jibun || 0), 0);
      if (Math.abs(sum - 100) > 1e-9) e.push(`inventors 지분 합계가 100이 아님(${sum})`);
      if (list.filter((v) => v?.self).length > 1) e.push('self: true는 1명만');
    }
  }
  const r = Number(extra?.research?.giyeoRate);
  if (extra?.research && !extra.research.jugwan) e.push('research.jugwan(주관기관) 누락 — 서버 필수');
  if (extra?.research && (!extra.research.gwajeKeyword || !extra.research.gwajeNo || !(r > 0 && r <= 100))) e.push('research는 gwajeKeyword(과제명 일부)·gwajeNo(교내 과제번호)·0 초과 100 이하 giyeoRate 필요');
  if (!extra?.inventor && !extra?.inventors && !extra?.research) e.push('inventor(s) 또는 research 중 하나 이상');
  if (e.length) throw new Error(`plan 오류: ${e.join(' / ')}`);
  return extra;
}

export async function saveJisikTabs(env, shincheongNo, extra, { dryRun = false } = {}) {
  const { context, dialogs } = env;
  const onLog = env.onLog || (() => {});
  validateExtra(extra);
  let page = null;
  let form = null;
  const out = { shincheongNo, dryRun };
  try {
    page = await context.newPage();
    await ensureLogin(page, { onLog });
    form = await openSaved(context, page, shincheongNo, onLog);
    // 발명책임자 사번·성명 — 사번 검색 팝업은 성명으로만 찾아진다(사번 검색 0건, 15차 정찰). 같은 이름이 여럿이라 사번 칸이 같은 행을 고른다. 값은 출력하지 않음
    const sabeon = await form.inputValue('#CP1_txtSabeon').catch(() => '');
    const chaegimNm = await form.inputValue('#CP1_txtNm').catch(() => '');

    if (extra.inventor) {
      await gotoTab(form, 'CP1_btnTab2');
      const before = await gridRows(form);
      if (before.length) {
        onLog(`발명자정보: 이미 ${before.length}행 — 건너뜀`);
        out.inventor = { skipped: true, rows: before.length };
      } else {
        onLog('발명자정보: [추가] → 교내 → 지분 → 사번 검색');
        await Promise.all([form.waitForNavigation({ timeout: 15000 }).catch(() => {}), form.click('#CP1_tbarBtn_New')]);
        await form.waitForTimeout(1500);
        await form.selectOption('#CP1_ddlGyonaeeoGb', 'R76010');
        if (!sabeon || !chaegimNm) throw new Error('발명책임자 사번·성명을 읽지 못함');
        await pickFromPopup(context, form, '#btnSabeon', chaegimNm, '발명자', () => onLog('발명자 검색 팝업(성명 검색, 사번 일치 행 선택)'), { exactCell: sabeon });
        await form.fill('#CP1_txtJibun', String(extra.inventor.jibun));
        const ok = await form.evaluate(() => ['CP1_txtSabeon', 'CP1_txtChaegimSosogNm', 'CP1_txtTelNo', 'CP1_txtEmail', 'CP1_txtJibun']
          .filter((id) => !(document.getElementById(id)?.value || '').trim()));
        if (ok.length) throw new Error(`발명자 입력 미반영: ${ok.join(', ')} (사번 팝업이 소속·전화·메일을 채우지 않음)`);
        if (dryRun) out.inventor = { filled: true, jibun: extra.inventor.jibun };
        else {
          const from = dialogs.length;
          await Promise.all([form.waitForNavigation({ timeout: 20000 }).catch(() => {}), form.click('#CP1_tbarBtn_Save')]);
          await form.waitForTimeout(2000);
          const rows = await gridRows(form);
          const messages = dialogs.slice(from).map((d) => d.message);
          if (!rows.length) throw new Error(`발명자 저장 결과 미확인 (메시지: ${messages.join(' | ')})`);
          out.inventor = { saved: true, rows: rows.length, jibun: extra.inventor.jibun, messages };
          onLog(`발명자정보 저장 — ${rows.length}행`);
        }
      }
    }

    if (extra.inventors) {
      await gotoTab(form, 'CP1_btnTab2');
      if (!sabeon || !chaegimNm) throw new Error('발명책임자 사번·성명을 읽지 못함');
      out.inventors = [];
      for (const [i, v] of extra.inventors.entries()) {
        const name = v.self ? chaegimNm : String(v.name).trim();
        const label = v.self ? `발명자 ${i + 1}(본인)` : `발명자 ${i + 1}`;
        const existing = await gridRows(form);
        if (existing.some((r) => (r[1] || '').trim() === name)) {
          onLog(`${label}: 이미 행이 있음 — 건너뜀`);
          out.inventors.push({ i, skipped: true, jibun: v.jibun });
          continue;
        }
        onLog(`${label}: [추가] → 교내 → 성명 검색 → 지분 ${v.jibun}%`);
        await Promise.all([form.waitForNavigation({ timeout: 15000 }).catch(() => {}), form.click('#CP1_tbarBtn_New')]);
        await form.waitForTimeout(1500);
        await form.selectOption('#CP1_ddlGyonaeeoGb', 'R76010');
        const opt = v.self ? { exactCell: sabeon } : { exactCell: name, cellIncludes: v.sosog || null, unique: true };
        await pickFromPopup(context, form, '#btnSabeon', name, label, () => onLog(`${label} 검색 팝업(성명 검색)`), opt);
        if (!v.self) {
          const picked = await form.inputValue('#CP1_txtNm').catch(() => '');
          if (picked && picked.trim() !== name) throw new Error(`${label} 선택 불일치`);
        }
        await form.fill('#CP1_txtJibun', String(v.jibun));
        const miss = await form.evaluate(() => ['CP1_txtSabeon', 'CP1_txtChaegimSosogNm', 'CP1_txtTelNo', 'CP1_txtEmail', 'CP1_txtJibun']
          .filter((id) => !(document.getElementById(id)?.value || '').trim()));
        if (miss.length) throw new Error(`${label} 입력 미반영: ${miss.join(', ')} (사번 팝업이 소속·전화·메일을 채우지 않음 — 화면에서 직접 확인)`);
        if (dryRun) { out.inventors.push({ i, filled: true, jibun: v.jibun }); onLog(`${label}: dryRun — 저장 안 함(다음 사람은 건너뜀)`); break; }
        const from = dialogs.length;
        await Promise.all([form.waitForNavigation({ timeout: 20000 }).catch(() => {}), form.click('#CP1_tbarBtn_Save')]);
        await form.waitForTimeout(2000);
        const rows = await gridRows(form);
        const messages = dialogs.slice(from).map((d) => d.message);
        if (!rows.some((r) => (r[1] || '').trim() === name)) throw new Error(`${label} 저장 결과 미확인 (메시지: ${messages.join(' | ')})`);
        out.inventors.push({ i, saved: true, jibun: v.jibun, messages });
        onLog(`${label} 저장 — 지금 ${rows.length}행`);
      }
      const final = await gridRows(form);
      out.inventorRows = final.map((r) => ({ gubun: r[0], jibun: r[3] })); // 이름·연락처는 내보내지 않음
    }

    if (extra.research) {
      if (dryRun && (out.inventor?.filled || out.inventors?.some((x) => x.filled))) {
        out.research = { skipped: 'dryRun에서는 발명자 행이 없어 연구정보 탭으로 넘어갈 수 없음(chkMove)' };
      } else {
        await gotoTab(form, 'CP1_btnTab3');
        const before = await gridRows(form);
        if (before.length) {
          onLog(`연구정보: 이미 ${before.length}행 — 건너뜀`);
          out.research = { skipped: true, rows: before.length };
        } else {
          onLog('연구정보: 과제 검색 → 기여율');
          if (!(await form.isChecked('#CP1_chkBongyoYn').catch(() => true))) {
            await Promise.all([form.waitForNavigation({ timeout: 8000 }).catch(() => {}), form.check('#CP1_chkBongyoYn')]);
            await form.waitForTimeout(1000);
          }
          const row = await pickFromPopup(context, form, '#CP1_btnGwajeCd', extra.research.gwajeKeyword, '연구과제', onLog, { exactCell: extra.research.gwajeNo });
          await form.fill('#CP1_txtGiyeoRate', String(extra.research.giyeoRate));
          const R = extra.research;
          for (const [id, v] of [['CP1_txtJugwanGigwanNm', R.jugwan], ['CP1_txtBucheoNm', R.bucheo], ['CP1_txtJeongbuGwajeNo', R.jeongbuGwajeNo],
            ['CP1_txtChamyeoGieobNm', R.chamyeo], ['CP1_txtYeonguJeonmunGigwan', R.jeonmun]]) {
            if (v) await form.fill('#' + id, String(v));
          }
          const gwaje = await form.evaluate(() => ({ no: document.getElementById('CP1_txtGwajeNo')?.value || '', nm: document.getElementById('CP1_txtGwajeNm')?.value || '' }));
          if (gwaje.no !== extra.research.gwajeNo) throw new Error(`연구과제 선택 불일치 (선택됨: ${gwaje.no || '없음'})`);
          if (dryRun) out.research = { filled: true, gwaje, giyeoRate: extra.research.giyeoRate, row };
          else {
            const from = dialogs.length;
            await Promise.all([form.waitForNavigation({ timeout: 20000 }).catch(() => {}), form.click('#CP1_tbarBtn_Save')]);
            await form.waitForTimeout(2000);
            const rows = await gridRows(form);
            const messages = dialogs.slice(from).map((d) => d.message);
            if (!rows.length) throw new Error(`연구정보 저장 결과 미확인 (메시지: ${messages.join(' | ')})`);
            out.research = { saved: true, rows: rows.map((r) => r.slice(0, 6).join(' · ')), messages };
            onLog(`연구정보 저장 — ${rows.length}행`);
          }
        }
      }
    }
    return out;
  } catch (error) {
    error.screenshot = await saveFailureShot(form && !form.isClosed() ? form : page, 'jisik-tabs');
    throw error;
  } finally {
    await form?.close().catch(() => {});
    await page?.close().catch(() => {});
  }
}

// ── CLI 래퍼 ─────────────────────────────────────────────────
export async function runSaveJisik(jsonPath, { onLog = () => {}, dryRun = false } = {}) {
  const t0 = Date.now();
  const plan = loadPlan(jsonPath);
  const { browser, context, dialogs } = await launch();
  try {
    const r = await saveJisik({ context, dialogs, onLog }, plan, { dryRun });
    emitResult({ ok: true, ...r, ms: Date.now() - t0 });
    await browser.close();
    process.exit(0);
  } catch (error) {
    await failExit({ name: 'jisik-save', error, dialogs });
  } finally {
    await browser.close().catch(() => {});
  }
}

export async function runSaveJisikTabs(shincheongNo, jsonPath, { onLog = () => {}, dryRun = false } = {}) {
  const t0 = Date.now();
  const extra = validateExtra(JSON.parse(fs.readFileSync(jsonPath, 'utf8')));
  const { browser, context, dialogs } = await launch();
  try {
    const r = await saveJisikTabs({ context, dialogs, onLog }, shincheongNo, extra, { dryRun });
    emitResult({ ok: true, ...r, ms: Date.now() - t0 });
    await browser.close();
    process.exit(0);
  } catch (error) {
    await failExit({ name: 'jisik-tabs', error, dialogs });
  } finally {
    await browser.close().catch(() => {});
  }
}
