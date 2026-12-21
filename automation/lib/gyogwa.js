// ─────────────────────────────────────────────────────────────
//  교과과정등록 (글로컬학사행정 > 교과과정 > 교과과정관리 > 교과과정등록, SDB001) 결정적 플로우
//  정찰: docs/recon-uwin.md 「SDB001 교과과정등록」 절 (2026-11-25)
//
//  경계 (ADR-0006과 같은 취지): 자동화는 교과목 한 건씩 [저장]('작성' 상태)까지.
//  목록의 [신청](CP1_btnJeobsu)·[신청취소]는 사람이 화면에서 직접 — 이 파일에서 누르지 않는다.
//
//  화면 구조 요약
//   - 목록(SDB001): 년도 CP1_txtYy, 관리소속 CP1_sosog_cd(+Tab → 소속코드조회 팝업), [조회] CP1_btnRetrieve,
//     [추가] CP1_btnAdd → iframe 모달 SDB001_01.aspx, 목록 [삭제] CP1_btnSeungin(id 이름과 달리 삭제).
//   - 추가 모달: 대학구분(ddlDaehagGb)·구분(ddlGb=과목코드)·검색어 → [조회] → 과목번호 링크 클릭(go_RetrieveSebu)
//     → 아래 등록칸이 과목 정보로 채워짐 → 학기·학기차·과정구분·이수구분·강의실유형·주야·개설소속·주관학부·
//     대학원 전공분야 입력 → [저장] → 화면 안 모달 "저장 하시겠습니까?"[예] → "자료를 저장하였습니다."[확인]
//   - 소속 검색 팝업(SosogSearch.aspx, iframe): 코드 셀 클릭으로 선택. 목록이 비면 [소속코드] 라디오 → 검색어 → [조회].
//   - 기존 행 상세: SDB001_03.aspx (주소 직접 열기 가능, 읽기만 사용).
//   - GUWIN 화면은 셸의 레거시 인증 쿠키(.UWINAuthCookie)가 생긴 뒤에 열어야 튕기지 않는다.
// ─────────────────────────────────────────────────────────────
import fs from 'node:fs';
import { launch, ensureLogin, switchIdentity, gotoLegacy, saveFailureShot, emitResult, failExit } from './uwin.js';

const ORIGIN = 'https://uwin.ulsan.ac.kr';
const B = ORIGIN + '/GUWIN/SCFF/SCURM/B/';
export const SDB001_URL = B + 'SDB001.aspx?&UWIN_CD=H&SYSTEM_CD=S&seq=1&pid=DBSDB001&IS_ADMIN=1';
const noop = () => {};

// 콤보 값 (정찰 2026-11-25, 화면 항목 그대로) — 입력은 화면 표시 텍스트로 받고 실행 시 다시 대조한다
export const GWAJEONG = { 석사과정: 'C01310', 박사과정: 'C01410', 석박사통합과정: 'C01420' };
// 목록의 짧은 표기 → 등록 화면 표기
const GWAJEONG_SHORT = { 석사: '석사과정', 박사: '박사과정', 통합: '석박사통합과정' };
const ISU_SHORT = { 복전필: '복수전공' };
export const ISU_ALLOWED = ['전공', '필수', '공통', '공통선택', '선택', '전공보충', '전공선수', '복수전공'];

// ── plan 검증 ────────────────────────────────────────────────
//  { yy, identity(신분 부서코드), sosog(관리소속=전공코드), gaeseol?, jugwan?,
//    items: [{ haggi:'1'|'2', code, name?, gwajeong, isu, ganguisil?, jeongong?, juya?, hagnyeon? }] }
export function normalizeGwajeong(v) {
  const s = String(v || '').trim();
  return GWAJEONG_SHORT[s] || (s === '석박사통합' ? '석박사통합과정' : s);
}
export function normalizeIsu(v) {
  const s = String(v || '').trim();
  return ISU_SHORT[s] || s;
}

export function validatePlan(plan) {
  const errors = [];
  if (!/^\d{4}$/.test(String(plan.yy || ''))) errors.push('yy(개설년도 4자리) 누락');
  if (!/^\d{5}$/.test(String(plan.identity || ''))) errors.push('identity(신분 부서코드 5자리) 누락');
  if (!/^\d{5}$/.test(String(plan.sosog || ''))) errors.push('sosog(관리소속=전공코드 5자리) 누락');
  const items = Array.isArray(plan.items) ? plan.items : [];
  if (!items.length) errors.push('items 비어 있음');
  const seen = new Set();
  const out = items.map((it, i) => {
    const n = {
      haggi: String(it.haggi ?? '').trim(),
      code: String(it.code || '').trim().toUpperCase(),
      name: it.name ? String(it.name).trim() : '',
      gwajeong: normalizeGwajeong(it.gwajeong),
      isu: normalizeIsu(it.isu || '전공'),
      ganguisil: String(it.ganguisil || '일반강의실').trim(),
      jeongong: String(it.jeongong || '전공').trim(),
      juya: String(it.juya || '주간').trim(),
      hagnyeon: String(it.hagnyeon ?? '0').trim(),
    };
    const at = `items[${i}](${n.code || '?'})`;
    if (!['1', '2'].includes(n.haggi)) errors.push(`${at}: 학기는 1 또는 2`);
    if (!/^[A-Z0-9]{5,8}$/.test(n.code)) errors.push(`${at}: 과목코드 형식 오류`);
    if (!GWAJEONG[n.gwajeong]) errors.push(`${at}: 과정구분은 ${Object.keys(GWAJEONG).join('/')}`);
    if (!ISU_ALLOWED.includes(n.isu)) errors.push(`${at}: 이수구분은 ${ISU_ALLOWED.join('/')}`);
    const key = `${n.haggi}|${n.code}|${n.gwajeong}`;
    if (seen.has(key)) errors.push(`${at}: 같은 학기·과목·과정 중복`);
    seen.add(key);
    return n;
  });
  if (errors.length) throw new Error(`plan 오류: ${errors.slice(0, 15).join(' / ')}${errors.length > 15 ? ` 외 ${errors.length - 15}건` : ''}`);
  return {
    yy: String(plan.yy), identity: String(plan.identity), sosog: String(plan.sosog),
    gaeseol: String(plan.gaeseol || plan.sosog), jugwan: String(plan.jugwan || plan.sosog), items: out,
  };
}

export function loadPlan(jsonPath) {
  return validatePlan(JSON.parse(fs.readFileSync(jsonPath, 'utf8')));
}

// ── 화면 공용 ────────────────────────────────────────────────
async function waitLegacyAuth(context, page, ms = 30000) {
  for (let t = 0; t < ms; t += 500) {
    if ((await context.cookies(ORIGIN)).some((c) => c.name === '.UWINAuthCookie')) return true;
    await page.waitForTimeout(500);
  }
  return false;
}

/** 소속코드조회 팝업(iframe)에서 code 선택. 열기는 호출자가 (Tab 또는 돋보기 버튼). */
async function pickSosogInPopup(page, code, onLog) {
  await page.waitForTimeout(2500);
  const cell = (f) => f.locator('a, td', { hasText: new RegExp(`^\\s*${code}\\s*$`) }).first();
  for (const f of page.frames()) {
    if (!/SosogSearch/i.test(f.url())) continue;
    if (!(await cell(f).count().catch(() => 0))) {
      await f.locator('label', { hasText: '소속코드' }).first().click().catch(noop);
      await f.locator('#CP1_txtSearch_I').fill(code);
      await f.locator('#CP1_btnSearch').click();
      await page.waitForTimeout(2500);
    }
    if (await cell(f).count().catch(() => 0)) {
      await cell(f).click();
      await page.waitForTimeout(2500);
      return true;
    }
  }
  onLog(`소속코드조회에서 ${code}를 찾지 못함`);
  return false;
}

/** 목록 화면 열기: 로그인 → 신분 → 레거시 인증 → SDB001 → 관리소속 지정 */
export async function openMain(env, { identity, sosog, yy }) {
  const { context, onLog = noop } = env;
  const page = await context.newPage();
  await page.setViewportSize({ width: 1500, height: 950 }).catch(noop);
  await ensureLogin(page, { onLog });
  await switchIdentity(page, identity, { onLog });
  if (!(await waitLegacyAuth(context, page))) {
    // 파일 세션을 이어 쓴 경우 레거시 핸드셰이크가 다시 일어나지 않아 GUWIN이 계속 튕긴다(정찰 2026-11-25) — 새로 로그인
    onLog('레거시 인증 쿠키 없음 — 쿠키를 지우고 다시 로그인');
    await context.clearCookies();
    await ensureLogin(page, { onLog });
    await switchIdentity(page, identity, { onLog });
    if (!(await waitLegacyAuth(context, page))) onLog('레거시 인증 쿠키 미확인 — 진입 재시도로 진행');
  }
  if (!(await gotoLegacy(page, SDB001_URL, '#CP1_sosog_cd_I', { onLog, tries: 4 }))) {
    throw new Error('교과과정등록(SDB001) 진입 실패 — 이 계정의 메뉴 권한 또는 세션을 확인하세요 (로그아웃 후 다시 시도)');
  }
  await page.waitForTimeout(1500);
  const cur = await page.locator('#CP1_sosog_cd_I').inputValue();
  if (cur !== sosog) {
    await page.locator('#CP1_sosog_cd_I').fill(sosog);
    await page.locator('#CP1_sosog_cd_I').press('Tab');
    if (!(await pickSosogInPopup(page, sosog, onLog))) throw new Error(`관리소속 ${sosog} 선택 실패`);
  }
  const nm = await page.locator('#CP1_sosog_nm_I').inputValue().catch(() => '');
  if ((await page.locator('#CP1_sosog_cd_I').inputValue()) !== sosog) throw new Error(`관리소속이 ${sosog}로 바뀌지 않음`);
  if (yy) await setYear(page, yy);
  return { page, sosogName: nm };
}

async function setYear(page, yy) {
  if ((await page.locator('#CP1_txtYy_I').inputValue()) === String(yy)) return;
  await page.locator('#CP1_txtYy_I').fill(String(yy));
  await page.locator('#CP1_txtYy_I').press('Tab');
  await page.waitForTimeout(800);
}

async function waitGrid(page, ms = 30000) {
  for (let t = 0; t < ms; t += 500) {
    const busy = await page.locator('text=로딩중').first().isVisible().catch(() => false);
    if (!busy) {
      const ready = await page.evaluate(() => !!(window.gridView && typeof window.gridView.GetPageCount === 'function')).catch(() => false);
      if (ready) { await page.waitForTimeout(800); return true; }
    }
    await page.waitForTimeout(500);
  }
  return false;
}

const readRowsOnPage = (page) => page.evaluate(() => [...document.querySelectorAll('tr')]
  .filter((tr) => /^CP1_gridView_DXDataRow\d+$/.test(tr.id))
  .map((tr) => [...tr.children].map((td) => td.innerText.trim())));

function toRow(c) {
  return {
    code: c[1], name: c[2], haggi: c[3], hagnyeon: c[4], isu: normalizeIsu(c[5]), abeek: c[6],
    gwajeong: normalizeGwajeong(c[7]), hagjeom: c[8], iron: c[9], silseub: c[10], status: c[14],
  };
}

/** 현재 년도·관리소속으로 조회해 전체 행(모든 페이지) 반환 */
async function retrieveAll(page) {
  await page.locator('#CP1_btnRetrieve').click();
  await page.waitForTimeout(2500);
  if (!(await waitGrid(page))) throw new Error('목록 로딩이 끝나지 않음');
  const pc = await page.evaluate(() => window.gridView.GetPageCount()).catch(() => 1);
  // 다시 조회해도 그리드는 직전에 보던 페이지에 머문다 — 현재 페이지를 첫 페이지로 세면 행이 빠지고 겹친다(실측 128행 → 106·110행)
  let rows = [];
  for (let i = 0; i < pc; i++) {
    const cur = await page.evaluate(() => window.gridView.GetPageIndex()).catch(() => -1);
    if (cur !== i) {
      await page.evaluate((n) => window.gridView.GotoPage(n), i);
      await page.waitForTimeout(2500);
      await waitGrid(page);
    }
    rows = rows.concat(await readRowsOnPage(page));
  }
  return rows.filter((c) => c.length > 14 && c[1]).map(toRow);
}

// ── 목록 조회 (읽기 전용) ────────────────────────────────────
export async function listGyogwa(env, { yy, identity, sosog }) {
  const { onLog = noop } = env;
  let page = null;
  try {
    const opened = await openMain(env, { identity, sosog, yy });
    page = opened.page;
    const rows = await retrieveAll(page);
    onLog(`${yy}학년도 ${sosog}: ${rows.length}행`);
    return { yy, sosog, sosogName: opened.sosogName, rows };
  } catch (error) {
    error.screenshot = await saveFailureShot(page, 'gyogwa-list');
    throw error;
  } finally {
    await page?.close().catch(noop);
  }
}

// ── 저장 (교과목 한 건씩 '작성' 상태까지) ────────────────────
const addFrame = (page) => page.frames().find((f) => /SDB001_01\.aspx/i.test(f.url()));

async function waitAddFrame(page, ms = 20000) {
  for (let t = 0; t < ms; t += 500) {
    const f = addFrame(page);
    const shown = f && await f.frameElement().then((el) => el.isVisible()).catch(() => false);
    if (shown && await f.locator('#CP1_txtGwamogNm_I').count().catch(() => 0)) return f;
    await page.waitForTimeout(500);
  }
  throw new Error('추가 모달(SDB001_01)이 열리지 않음');
}

/** 화면 안 알림 모달 문구 (프레임 어디든) */
async function modalMessage(page) {
  for (const f of page.frames()) {
    // 보이는 [예]/[확인] 버튼에서 위로 올라가며 "알림" 제목과 본문을 함께 담은 상자를 찾는다
    const t = await f.evaluate(() => {
      const btns = [...document.querySelectorAll('button, input[type=button], a, span, div')]
        .filter((b) => b.offsetWidth && b.offsetHeight && b.children.length === 0 && /^(예|확인)$/.test((b.innerText || b.value || '').trim()));
      for (const b of btns) {
        let el = b;
        for (let i = 0; i < 8 && el; i++) {
          el = el.parentElement;
          const txt = el?.innerText || '';
          if (/알림/.test(txt) && txt.length < 400) {
            const body = txt.replace(/^\s*알림\s*/, '').replace(/(예|아니오|확인)\s*/g, ' ').replace(/\s+/g, ' ').trim();
            if (body) return body;
          }
        }
      }
      return '';
    }).catch(() => '');
    if (t) return { frame: f, text: t };
  }
  return null;
}

async function clickModalButton(page, label) {
  for (const f of page.frames()) {
    const b = f.getByRole('button', { name: label, exact: true }).first();
    if (await b.isVisible().catch(() => false)) { await b.click(); return true; }
  }
  return false;
}

/** DevExpress 콤보를 표시 텍스트로 선택 (항목에 없으면 예외) */
async function setCombo(frame, name, text) {
  const r = await frame.evaluate(({ n, t }) => {
    const c = ASPx.GetControlCollection().Get(n);
    if (!c) return { err: `콤보 ${n} 없음` };
    const items = [];
    for (let i = 0; i < c.GetItemCount(); i++) {
      const it = c.GetItem(i);
      items.push(it.text);
      if (it.text === t) { c.SetSelectedIndex(i); c.RaiseValueChangedEvent?.(); return { ok: true }; }
    }
    return { err: `${n}에 "${t}" 항목 없음 (가능: ${items.filter(Boolean).slice(0, 20).join(', ')})` };
  }, { n: name, t: text });
  if (r.err) throw new Error(r.err);
}

const comboText = (frame, name) => frame.evaluate((n) => ASPx.GetControlCollection().Get(n)?.GetText?.() ?? '', name);

async function closeAddModal(page, onLog) {
  if (!addFrame(page)) return;
  // 모달은 jQuery 모달(div.modal > iframe#iframePopUp), 닫기는 헤더의 a.modal__header-close (정찰 2026-11-25)
  const x = page.locator('a.modal__header-close').filter({ visible: true }).first();
  if (await x.count().catch(() => 0)) await x.click().catch(noop);
  await page.waitForTimeout(1500);
  const f = addFrame(page);
  if (f) {
    const visible = await f.frameElement().then((el) => el.isVisible()).catch(() => false);
    if (!visible) return;
  }
  if (addFrame(page)) {
    onLog('모달 닫기 실패 — 목록 화면을 다시 엽니다');
    throw Object.assign(new Error('reopen'), { reopen: true });
  }
}

/** 추가 모달에서 한 건 입력·저장. 반환: 저장 메시지 */
async function saveOne(page, plan, it, onLog) {
  await page.locator('#CP1_btnAdd').click();
  await page.waitForTimeout(3000); // [추가]는 포스트백 후 모달 iframe을 새로 읽는다 — 이전 모달 내용을 잡지 않게
  await page.waitForLoadState('load').catch(noop);
  let f = await waitAddFrame(page);
  const stale = await f.evaluate(() => ASPx.GetControlCollection().Get('CP1_txtGwamogCd')?.GetText?.() ?? '').catch(() => '');
  if (stale) { await page.waitForTimeout(3000); f = await waitAddFrame(page); }
  await setCombo(f, 'CP1_ddlDaehagGb', '대학원');
  await setCombo(f, 'CP1_ddlGb', '과목코드');
  await f.locator('#CP1_txtGwamogNm_I').fill(it.code);
  await f.locator('#CP1_btnRetrieve').click();
  await page.waitForTimeout(3000);
  f = await waitAddFrame(page);
  const link = f.locator('a.dxeHyperlink', { hasText: new RegExp(`^${it.code}$`) });
  const n = await link.count();
  if (!n) throw new Error(`${it.code}: 교과목 LIST에 없음 (대학원 과목코드 검색)`);
  if (n > 1) throw new Error(`${it.code}: 교과목 LIST에 ${n}건 — 수동 확인 필요`);
  await link.first().click();
  await page.waitForTimeout(3000);
  f = await waitAddFrame(page);
  const picked = await f.evaluate(() => {
    const g = (k) => ASPx.GetControlCollection().Get(k)?.GetText?.() ?? '';
    return { code: g('CP1_txtGwamogCd'), name: g('CP1_txtGwamogNm1'), daehag: g('CP1_txtDaehagGb'), hagjeom: g('CP1_txtHagjeom') };
  });
  if (picked.code !== it.code) throw new Error(`${it.code}: 과목 선택 미반영 (화면 과목코드 "${picked.code}")`);
  if (it.name && picked.name.replace(/\s/g, '') !== it.name.replace(/\s/g, '')) {
    throw new Error(`${it.code}: 과목명 불일치 — 계획 "${it.name}", 화면 "${picked.name}"`);
  }
  if (picked.daehag !== '대학원') throw new Error(`${it.code}: 소속구분이 대학원이 아님("${picked.daehag}")`);

  await f.locator('#CP1_txtHaggi_I').fill(it.haggi);
  await f.locator('#CP1_txtHagnyeon_I').fill(it.hagnyeon);
  await setCombo(f, 'CP1_ddlGwajeongGb', it.gwajeong);
  await setCombo(f, 'CP1_ddlIsuGb', it.isu);
  await setCombo(f, 'CP1_ddlGanguisilGb', it.ganguisil);
  await setCombo(f, 'CP1_ddlJuyaGb', it.juya);
  await setCombo(f, 'CP1_ddlJeongong_gb', it.jeongong);
  await page.waitForTimeout(1000);
  f = await waitAddFrame(page);
  for (const [inp, btn, code] of [['#CP1_sosog_cd1_I', '#SosogSearch1', plan.gaeseol], ['#CP1_sosog_cd2_I', '#SosogSearch2', plan.jugwan]]) {
    await f.locator(inp).fill(code);
    await f.locator(btn).click();
    if (!(await pickSosogInPopup(page, code, onLog))) throw new Error(`${it.code}: 소속 ${code} 선택 실패`);
    f = await waitAddFrame(page);
  }

  // 저장 전 대조 — 화면 값이 계획과 다르면 저장하지 않는다
  const v = await f.evaluate(() => {
    const g = (k) => ASPx.GetControlCollection().Get(k)?.GetText?.() ?? '';
    return {
      haggi: g('CP1_txtHaggi'), hagnyeon: g('CP1_txtHagnyeon'), gwajeong: g('CP1_ddlGwajeongGb'), isu: g('CP1_ddlIsuGb'),
      ganguisil: g('CP1_ddlGanguisilGb'), juya: g('CP1_ddlJuyaGb'), jeongong: g('CP1_ddlJeongong_gb'),
      gaeseol: g('CP1_sosog_cd1'), gaeseolNm: g('CP1_sosog_nm1'), jugwan: g('CP1_sosog_cd2'), jugwanNm: g('CP1_sosog_nm2'), yy: g('CP1_txtYy'),
    };
  });
  const want = { haggi: it.haggi, hagnyeon: it.hagnyeon, gwajeong: it.gwajeong, isu: it.isu, ganguisil: it.ganguisil, juya: it.juya, jeongong: it.jeongong, gaeseol: plan.gaeseol, jugwan: plan.jugwan, yy: plan.yy };
  const diff = Object.entries(want).filter(([k, w]) => String(v[k]) !== String(w)).map(([k, w]) => `${k}: 화면 "${v[k]}" ≠ 계획 "${w}"`);
  if (!v.gaeseolNm || !v.jugwanNm) diff.push('개설소속/주관학부 이름이 비어 있음(소속 선택 미반영)');
  if (diff.length) throw new Error(`${it.code}: 저장 전 대조 불일치 — ${diff.join(' / ')}`);

  await f.locator('#CP1_btnSave').click();
  await page.waitForTimeout(2000);
  const ask = await modalMessage(page);
  if (!ask || !/저장\s*하시겠습니까/.test(ask.text)) throw new Error(`${it.code}: 저장 확인창이 뜨지 않음 (${ask?.text || '메시지 없음'})`);
  await clickModalButton(page, '예');
  await page.waitForTimeout(3500);
  const res = await modalMessage(page);
  const msg = res?.text || '';
  await clickModalButton(page, '확인');
  await page.waitForTimeout(1200);
  if (!/저장하였습니다|저장되었습니다/.test(msg)) throw new Error(`${it.code}: 저장 실패 — ${msg || '결과 메시지 없음'}`);
  return msg;
}

/**
 * 계획의 교과목을 순서대로 저장('작성' 상태). 이미 같은 학기·과목·과정이 목록에 있으면 건너뛴다.
 * @param {number} maxItems 이번 호출에서 저장할 최대 건수 (MCP는 나눠 호출) — 0이면 전부
 * @returns {{ saved:[], skipped:[], failed:[], remaining: item[] }}
 */
export async function saveGyogwa(env, plan, { maxItems = 0, stopOnError = 3 } = {}) {
  const { onLog = noop } = env;
  let page = null;
  const saved = []; const skipped = []; const failed = [];
  try {
    page = (await openMain(env, { identity: plan.identity, sosog: plan.sosog, yy: plan.yy })).page;
    const existing = await retrieveAll(page);
    const has = new Set(existing.map((r) => `${r.haggi}|${r.code}|${r.gwajeong}`));
    const todo = [];
    for (const it of plan.items) {
      if (has.has(`${it.haggi}|${it.code}|${it.gwajeong}`)) skipped.push({ ...it, reason: '이미 등록됨' });
      else todo.push(it);
    }
    const batch = maxItems > 0 ? todo.slice(0, maxItems) : todo;
    let consecutive = 0;
    for (const [i, it] of batch.entries()) {
      onLog(`(${i + 1}/${batch.length}) ${it.haggi}학기 ${it.code} ${it.name || ''} — ${it.gwajeong}/${it.isu}`);
      try {
        const msg = await saveOne(page, plan, it, onLog);
        saved.push({ ...it, message: msg });
        consecutive = 0;
      } catch (e) {
        failed.push({ ...it, error: e.message });
        onLog(`실패: ${e.message}`);
        consecutive += 1;
      }
      try {
        await closeAddModal(page, onLog);
      } catch (e) {
        if (!e.reopen) throw e;
        await page.close().catch(noop);
        page = (await openMain(env, { identity: plan.identity, sosog: plan.sosog, yy: plan.yy })).page;
      }
      if (stopOnError && consecutive >= stopOnError) { onLog(`연속 ${consecutive}건 실패 — 중단`); break; }
    }
    // 사후 확인: 목록 재조회로 저장분이 '작성'으로 보이는지
    const after = await retrieveAll(page);
    const afterKey = new Map(after.map((r) => [`${r.haggi}|${r.code}|${r.gwajeong}`, r]));
    for (const s of saved) {
      const r = afterKey.get(`${s.haggi}|${s.code}|${s.gwajeong}`);
      s.listed = r ? r.status : '목록에 없음';
    }
    const done = new Set([...saved, ...skipped].map((x) => `${x.haggi}|${x.code}|${x.gwajeong}`));
    const remaining = plan.items.filter((x) => !done.has(`${x.haggi}|${x.code}|${x.gwajeong}`));
    return { saved, skipped, failed, remaining, total: after.length };
  } catch (error) {
    error.screenshot = await saveFailureShot(page, 'gyogwa-save');
    error.partial = { saved, skipped, failed };
    throw error;
  } finally {
    await page?.close().catch(noop);
  }
}

// ── 삭제 ('작성' 상태 행만, 목록 체크 → [삭제]) ──────────────
export async function deleteGyogwa(env, { yy, identity, sosog, items }) {
  const { onLog = noop } = env;
  let page = null;
  const deleted = []; const messages = [];
  const keyOf = (x) => `${x.haggi}|${String(x.code).toUpperCase()}|${normalizeGwajeong(x.gwajeong)}`;
  try {
    page = (await openMain(env, { identity, sosog, yy })).page;
    const before = await retrieveAll(page);
    // 사전 확인: 모든 대상이 목록에 있고 '작성' 상태여야 한 건도 지우지 않고 시작한다
    for (const it of items) {
      const r = before.find((x) => keyOf(x) === keyOf(it));
      if (!r) throw new Error(`${it.code}(${it.haggi}학기 ${normalizeGwajeong(it.gwajeong)})가 목록에 없음`);
      if (r.status !== '작성') throw new Error(`${it.code}(${it.haggi}학기)는 상태가 '${r.status}' — 작성 상태만 삭제`);
    }
    // 한 건씩: 과목번호 필터로 그 과목 행만 남긴 뒤(여러 페이지 대응) 해당 학기·과정 행만 체크 → [삭제]
    for (const it of items) {
      const code = String(it.code).toUpperCase();
      await page.evaluate((c) => window.gridView.AutoFilterByColumn(1, c), code);
      await page.waitForTimeout(2500);
      if (!(await waitGrid(page))) throw new Error('필터 후 목록 로딩이 끝나지 않음');
      const rows = await readRowsOnPage(page);
      if (rows.some((c) => c[1] !== code)) throw new Error(`${code} 필터가 적용되지 않음 — 다른 과목 행이 보임`);
      const idxs = rows.map((c, i) => [toRow(c), i]).filter(([r]) => keyOf(r) === keyOf(it));
      if (idxs.length !== 1) throw new Error(`${code}(${it.haggi}학기) 대상 행이 ${idxs.length}건`);
      const [[row, idx]] = idxs;
      const domIdx = await page.evaluate((n) => [...document.querySelectorAll('tr')].filter((tr) => /^CP1_gridView_DXDataRow\d+$/.test(tr.id))[n].id, idx);
      await page.locator(`#${domIdx} input[type=checkbox], #${domIdx} .dxWeb_edtCheckBoxUnchecked, #${domIdx} [class*=CheckBox]`).last().click();
      onLog(`[삭제] ${it.haggi}학기 ${code} ${row.name}`);
      await page.locator('#CP1_btnSeungin').click();
      await page.waitForTimeout(2000);
      const ask = await modalMessage(page);
      if (ask?.text) messages.push(ask.text);
      if (ask && /하시겠습니까/.test(ask.text)) { await clickModalButton(page, '예'); await page.waitForTimeout(3500); }
      const res = await modalMessage(page);
      if (res?.text) messages.push(res.text);
      await clickModalButton(page, '확인');
      await page.waitForTimeout(1500);
      deleted.push(row);
    }
    // 필터 해제 직후의 그리드는 페이지 수가 어긋나게 읽힐 수 있다(실측: 128행을 106행으로) — 화면을 새로 열어 센다
    await page.evaluate(() => window.gridView.ClearFilter()).catch(noop);
    await page.waitForTimeout(1500);
    await page.close().catch(noop);
    page = (await openMain(env, { identity, sosog, yy })).page;
    const after = await retrieveAll(page);
    const want = new Set(items.map(keyOf));
    const left = after.filter((r) => want.has(keyOf(r)));
    if (left.length) throw new Error(`삭제 후에도 ${left.length}건 남음 (메시지: ${messages.join(' / ')})`);
    if (after.length !== before.length - items.length) throw new Error(`삭제 전 ${before.length}행 → 후 ${after.length}행 (예상 ${before.length - items.length}) — 목록을 확인하세요`);
    return { deleted, messages, total: after.length };
  } catch (error) {
    error.screenshot = await saveFailureShot(page, 'gyogwa-delete');
    error.partial = { deleted };
    throw error;
  } finally {
    await page?.close().catch(noop);
  }
}

// ── 이전 년도 목록으로 계획 채우기 (과정구분·이수구분 복사) ──
/** items에 과정구분/이수구분이 없으면 prevRows(같은 학기·과목)에서 채운다. 이전 년도에 없으면 fallback 사용 */
export function fillFromPrevious(items, prevRows, { fallbackGwajeong = '석박사통합과정' } = {}) {
  const byHaggi = new Map(prevRows.map((r) => [`${r.haggi}|${r.code}`, r]));
  const byCode = new Map(prevRows.map((r) => [r.code, r]));
  return items.map((it) => {
    const src = byHaggi.get(`${it.haggi}|${String(it.code).toUpperCase()}`) || byCode.get(String(it.code).toUpperCase());
    return {
      ...it,
      gwajeong: it.gwajeong || src?.gwajeong || fallbackGwajeong,
      isu: it.isu || src?.isu || '전공',
      name: it.name || src?.name || '',
      source: src ? (byHaggi.has(`${it.haggi}|${String(it.code).toUpperCase()}`) ? '전년도 같은 학기' : '전년도 다른 학기') : `전년도 없음(기본 ${fallbackGwajeong})`,
    };
  });
}

// ── CLI 래퍼 ─────────────────────────────────────────────────
export async function runList({ yy, identity, sosog }, { onLog = noop } = {}) {
  const { browser, context, dialogs } = await launch();
  try {
    const r = await listGyogwa({ context, dialogs, onLog }, { yy, identity, sosog });
    emitResult({ ok: true, ...r });
    await browser.close();
    process.exit(0);
  } catch (error) {
    await failExit({ name: 'gyogwa-list', error, dialogs });
  } finally {
    await browser.close().catch(noop);
  }
}

export async function runSave(jsonPath, { onLog = noop, maxItems = 0 } = {}) {
  const t0 = Date.now();
  const plan = loadPlan(jsonPath);
  const { browser, context, dialogs } = await launch();
  try {
    const r = await saveGyogwa({ context, dialogs, onLog }, plan, { maxItems });
    emitResult({ ok: r.failed.length === 0, ...r, ms: Date.now() - t0 });
    await browser.close();
    process.exit(r.failed.length ? 1 : 0);
  } catch (error) {
    await failExit({ name: 'gyogwa-save', error, dialogs });
  } finally {
    await browser.close().catch(noop);
  }
}

export async function runDelete(jsonPath, { onLog = noop } = {}) {
  const spec = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  const { browser, context, dialogs } = await launch();
  try {
    const r = await deleteGyogwa({ context, dialogs, onLog }, spec);
    emitResult({ ok: true, ...r });
    await browser.close();
    process.exit(0);
  } catch (error) {
    await failExit({ name: 'gyogwa-delete', error, dialogs });
  } finally {
    await browser.close().catch(noop);
  }
}
