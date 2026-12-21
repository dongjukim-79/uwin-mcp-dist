// ─────────────────────────────────────────────────────────────
//  품의 목록 조회 · 상세 읽기 (읽기 전용) — 재사용(과거 품의 복제)의 기반
//  목록 앵커의 onclick이 분류별 페이지 URL(pop('CDB29U_13.aspx?gwanli_no=…'))을
//  담고 있어 분류 판별과 직접 열기가 한 번에 된다 [9차 정찰].
// ─────────────────────────────────────────────────────────────
import { ensureLogin, switchIdentity, getCurrentIdentity, saveFailureShot } from './uwin.js';
import { LIST_URL, FORM_TYPES } from './jeonghyeong.js';

const BASE = 'https://uwin.ulsan.ac.kr/GEFF/ACNT/B/';
const PAGE_TYPE = {
  CDB29U_01: '비정형품의서', CDB29U_11: '간담회비', CDB29U_12: '회의비',
  CDB29U_13: '소모품비', CDB29U_14: '다과비', CDB29U_15: '인쇄', CDB29U_16: '기념품비',
};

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

async function retrieve(page, { from, to, title } = {}) {
  if (from || to || title) {
    if (from) await page.fill('#CP1_txtFrDt', from);
    if (to) await page.fill('#CP1_txtToDt', to);
    if (title) await page.fill('#CP1_txtJemog', title);
    await page.click('#CP1_btnRetrieve');
  } else {
    await page.click('#CP1_btnFrDt'); // 3월1일~현재
  }
  await page.waitForLoadState('load', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(1500);
}

function parseRows(page) {
  return page.evaluate(() => {
    const out = [];
    for (const a of document.querySelectorAll('a')) {
      const no = (a.innerText || '').trim();
      if (!/^\d{4}B\d+$/.test(no)) continue;
      const tr = a.closest('tr');
      if (!tr) continue;
      const c = [...tr.cells].map((x) => (x.innerText || '').replace(/\s+/g, ' ').trim());
      const onclick = a.getAttribute('onclick') || a.getAttribute('href') || '';
      const m = /pop\('([^']+)'/.exec(onclick);
      if (out.some((r) => r.gwanliNo === no)) continue; // 행 내 중복 앵커
      out.push({
        gwanliNo: no, title: c[1], amount: Number((c[2] || '0').replace(/[^0-9-]/g, '')),
        date: c[3], gyeoluiAmount: Number((c[4] || '0').replace(/[^0-9-]/g, '')),
        status: c[5], popupUrl: m ? m[1] : null,
      });
    }
    return out;
  });
}

/**
 * 품의 목록 조회.
 * @param opts {dept?, from?, to?, title?} 날짜는 yyyy.MM.dd. 미지정 시 3월1일~현재.
 */
export async function listPumui(env, opts = {}) {
  const { context } = env;
  const onLog = env.onLog || (() => {});
  let page = null;
  try {
    page = await context.newPage();
    await ensureLogin(page, { onLog });
    if (opts.dept) await switchIdentity(page, opts.dept, { onLog, optional: true });
    await openList(page);
    onLog('목록 조회');
    await retrieve(page, opts);
    const rows = await parseRows(page);
    return rows.map((r) => ({
      ...r,
      type: PAGE_TYPE[(r.popupUrl || '').split('.aspx')[0]] || '?',
    }));
  } catch (error) {
    error.screenshot = await saveFailureShot(page, 'pumui-list');
    throw error;
  } finally {
    await page?.close().catch(() => {});
  }
}

/**
 * 품의 상세 읽기 (재사용의 기반). 분류별 페이지를 열어 필드를 파싱한다.
 */
export async function readPumui(env, gwanliNo, opts = {}) {
  const { context } = env;
  const onLog = env.onLog || (() => {});
  let page = null;
  let form = null;
  try {
    page = await context.newPage();
    await ensureLogin(page, { onLog });
    let identity;
    if (opts.dept) ({ identity } = await switchIdentity(page, opts.dept, { onLog, optional: true }));
    else identity = await getCurrentIdentity(page);
    await openList(page);
    await retrieve(page, { from: opts.from, to: opts.to });
    const rows = await parseRows(page);
    const row = rows.find((r) => r.gwanliNo === gwanliNo);
    if (!row || !row.popupUrl) {
      throw new Error(`목록(기본 3월1일~현재)에서 ${gwanliNo}를 찾지 못함 — from/to로 기간을 지정해 다시 시도하세요.`);
    }
    const pageName = row.popupUrl.split('.aspx')[0];
    const type = PAGE_TYPE[pageName] || '?';
    onLog(`${gwanliNo} 열기 (${type})`);
    form = await context.newPage();
    // 앵커 URL엔 부서 파라미터가 없어 직접 진입 시 서버 오류 — 현재 신분 파라미터를 보강
    const url = `${BASE}${row.popupUrl}&cheo_cd=${identity.cheoCd}&bu_cd=${identity.buCd}&sosog_cd=${identity.sosogCd}`;
    await form.goto(url, { waitUntil: 'domcontentloaded' });
    await form.waitForTimeout(1500);

    const detail = await form.evaluate(() => {
      const g = (id) => {
        const e = document.getElementById(id);
        return e ? (e.value ?? '').trim() : null;
      };
      const lines = [];
      for (const chk of document.querySelectorAll('input[id^="CP1_repList_chkSel"]')) {
        const tr = chk.closest('tr');
        if (tr) lines.push([...tr.cells].map((c) => (c.innerText || '').replace(/\s+/g, ' ').trim()).filter(Boolean));
      }
      return {
        gwanliNo: g('CP1_txtGwanliNo'), 발의일자: g('CP1_txtBaluiDt'),
        발의부서: `${g('CP1_txtBaluiSosogCd') || g('CP1_hdnSosogCd') || ''} ${g('CP1_txtBaluiSosogNm') || g('CP1_txtSosogNm') || ''}`.trim(),
        수신부서: `${g('CP1_AAA16U1_txtSosogCode') || ''} ${g('CP1_AAA16U1_txtSosogName') || ''}`.trim(),
        제목: g('CP1_txtJemog'), 금액: g('CP1_txtAmt'),
        예산부서: `${g('CP1_txtYesanSosogCd') || ''} ${g('CP1_txtYesanSosogNm') || ''}`.trim(),
        계정과목: `${g('CP1_txtGwamogCd') || ''} ${g('CP1_txtGwamogNm') || ''}`.trim(),
        세목: `${g('CP1_txtSemogCd') || ''} ${g('CP1_txtSemogNm') || ''}`.trim(),
        산출근거: `${g('CP1_txtSanchulgeungeoNo') || ''} ${g('CP1_txtSanchulgeungeoNm') || ''}`.trim(),
        산출내역: g('CP1_txtSanchulNaeyeog'), 사용일: g('CP1_txtSayongFrDt') || g('CP1_txtSayongDt'),
        구입물품: g('CP1_txtMulpumNm'), 구입처: g('CP1_txtGeolaecheoNm'),
        참석자: g('CP1_txtChamseogja'), 장소: g('CP1_txtJangso'), 지급대상: g('CP1_txtJigeubDaesang'),
        비고: g('CP1_txtRem'), 내용: g('CP1_txtNaeyong'),
        lines,
      };
    });
    return { ...row, type, detail };
  } catch (error) {
    error.screenshot = await saveFailureShot(form || page, 'pumui-read');
    throw error;
  } finally {
    await form?.close().catch(() => {});
    await page?.close().catch(() => {});
  }
}
