// ─────────────────────────────────────────────────────────────
//  예산신청(G) [CCB010] 조회 — 본예산·추경 신청 내역 읽기 전용.
//  일반행정 > 예산관리 > 예산요구관리 > 예산신청(G)
//
//  화면 사실 [L2: 2026-11-26, recon-map/l2/CCB010.json]
//   - 조회조건: 회계년도 txthoegye_yy · 예산부서 txtYesanSosogCd · 예산작업구분 ddlYesanJageob_gb(본예산/추경1~3차)
//     · 수지 ddlsuji_gb · 회계 ddlhoegye_gb · 예산구분 ddlYesanGubun → [조회] #CP1_btnRetrieve (포스트백).
//     처음 열면 회계년도가 올해(작년 11월에 신청한 예산)로 잡혀 있다 — 다음 학년도는 연도를 바꿔 조회.
//   - 탭 3개: 예산신청(#CP1_tabYesanSincheong) · 예산요구현황(#CP1_tabYesanYoGu) · 인쇄(#CP1_tabYesanPrint).
//   - 예산신청 탭 그리드 #CP1_YesanSincheongPanel_gridView: 예산요구번호 1줄 = 단위사업·계정·세목·예산구분별 합계
//     (학부 전체가 합쳐져 있어 전공·트랙 적요는 안 보인다). 첫 DXDataRow는 빈 편집용 행.
//   - 예산요구현황 탭: 회계구분×예산구분 수입/지출 표 + 전자결재 상태 문구("전자결재 등록되었습니다…").
//   - 인쇄 탭 [인쇄] #btnPrint → 새 창 UbiReport(GEFF/GBUDG/CCB010_P.jrf) "예산신청서":
//     적요·산출근거·신청금액이 있다. 글자는 SVG <text>(쪽마다 svg 하나)로 그려지고, 쪽 이동은
//     #UbiHTMLViewerPageOption_N. 마지막 쪽에 수입합계·지출합계.
//   - 누르는 것은 [조회]·탭·[인쇄]뿐. 그리드 셀(SEClick)·추가·저장·전자결재는 건드리지 않는다.
// ─────────────────────────────────────────────────────────────
import { launch, ensureLogin, switchIdentity, saveFailureShot, emitResult, failExit } from './uwin.js';
import { throttleGate } from './throttle.js';

const BASE = 'https://uwin.ulsan.ac.kr';
export const CCB010_URL = BASE + '/GUWIN/GEFF/GBUDG/B/CCB010.aspx?&UWIN_CD=H&SYSTEM_CD=C&seq=1&pid=CBCCB010&IS_ADMIN=1';
const REPORT_HOST = 'http://ubireport.ulsan.ac.kr:8080';
export const JAGEOB = ['본예산 신청', '추경1차 신청', '추경2차 신청', '추경3차 신청'];

const noop = () => {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function toNumber(s) {
  const v = String(s ?? '').replace(/[,\s원]/g, '');
  if (!/^-?\d+$/.test(v)) return null;
  return Number(v);
}

// ── 순수 파서 — 테스트: test/yesansincheong.test.js ─────────────

/** 예산신청 탭 그리드 행(셀 글자 배열) → 행 객체. 첫 칸은 선택 버튼, 둘째 칸부터 머리행 순서 */
export function parseGridRows(rawRows) {
  return rawRows
    .filter((c) => /^\d{4}$/.test(c[1] || ''))
    .map((c) => ({
      yoguNo: c[1], danwi: c[2], danwiNm: c[3], saeob: c[4], saeobNm: c[5], suji: c[6],
      gwamog: c[7], gwamogNm: c[8], semog: c[9], semogNm: c[10],
      account: `${c[7]}-${c[9]}`, yesanGb: c[11], jaewon: c[12],
      amount: toNumber(c[13]), prevBudget: toNumber(c[14]), prevSpent: toNumber(c[15]),
    }));
}

// 예산신청서 리포트(CCB010_P) 칸의 x 범위 — 리포트 양식이 고정 폭이라 화면 좌표로 나눈다.
// 양식이 바뀌면 합계 대조(parseReportCells의 check)가 어긋나 오류로 드러난다.
const RCOL = {
  hoegye: [55, 80], danwi: [120, 140], suji: [228, 245], saeob: [260, 280], gwamog: [290, 310],
  semog: [440, 460], yesanGb: [575, 600], jeogyo: [640, 700], calc: [1225, 1260], amount: [1595, 1700],
};
const inCol = (c, k) => c.l >= RCOL[k][0] && c.l <= RCOL[k][1];

/**
 * 리포트 SVG 글자 칸 → 적요 행 + 합계 대조.
 * cells: [{ sv(쪽 번호 0부터), l, t, text }]
 * @returns {{ rows, totals:{ income, expense }, check:{ income, expense, ok } }}
 */
export function parseReportCells(cells) {
  const rows = [];
  let totIncome = null; let totExpense = null;
  const pages = [...new Set(cells.map((c) => c.sv))].sort((a, b) => a - b);
  for (const sv of pages) {
    const pc = cells.filter((c) => c.sv === sv);
    const head = pc.filter((c) => c.text === '적 요');
    if (!head.length) continue;
    const ht = Math.max(...head.map((c) => c.t));
    const anchors = pc.filter((c) => inCol(c, 'jeogyo') && c.t > ht + 5).sort((a, b) => a.t - b.t);
    anchors.forEach((a, i) => {
      const end = i + 1 < anchors.length ? anchors[i + 1].t - 4 : a.t + 56;
      const band = pc.filter((c) => c.t >= a.t - 4 && c.t < end);
      const pick = (k, re) => band.filter((c) => inCol(c, k)).map((c) => c.text).find((x) => !re || re.test(x)) ?? null;
      const suji = band.filter((c) => inCol(c, 'suji')).sort((x, y) => x.t - y.t).map((c) => c.text).join('');
      const gwamog = pick('gwamog', /^\d{4}$/);
      const semog = pick('semog', /^[0-9A-Z]{2}$/);
      rows.push({
        page: sv + 1,
        hoegye: pick('hoegye'), danwi: pick('danwi', /^[A-Z0-9]{2,4}$/), suji: suji || null, saeob: pick('saeob', /^[0-9A-Z]{2}$/),
        gwamog, gwamogNm: band.filter((c) => inCol(c, 'gwamog')).map((c) => c.text).find((x) => !/^\d{4}$/.test(x)) ?? null,
        semog, account: gwamog && semog ? `${gwamog}-${semog}` : null,
        yesanGb: pick('yesanGb'), jeogyo: a.text, calc: pick('calc'),
        amount: band.filter((c) => inCol(c, 'amount')).map((c) => toNumber(c.text)).find((n) => n !== null) ?? null,
      });
    });
    // 마지막 쪽: "수입합계 n" "지출합계 n" (화면 앞쪽 소계와 같은 문구가 두 번 나올 수 있어 첫 값만)
    const sorted = [...pc].sort((a, b) => a.t - b.t || a.l - b.l);
    sorted.forEach((c, i) => {
      const next = sorted.slice(i + 1).find((x) => toNumber(x.text) !== null);
      if (c.text === '수입합계' && totIncome === null && next) totIncome = toNumber(next.text);
      if (c.text === '지출합계' && totExpense === null && next) totExpense = toNumber(next.text);
    });
  }
  const sum = (s) => rows.filter((r) => r.suji === s).reduce((n, r) => n + (r.amount || 0), 0);
  const check = { income: sum('수입'), expense: sum('지출') };
  check.ok = totIncome !== null && totExpense !== null && check.income === totIncome && check.expense === totExpense;
  return { rows, totals: { income: totIncome, expense: totExpense }, check };
}

/** 예산요구현황 탭 본문 글자 → 회계·예산구분별 표 + 전자결재 상태 */
export function parseYoguText(text) {
  const t = String(text || '').replace(/\s+/g, ' ');
  const table = [];
  for (const hoegye of ['등록금', '비등록금']) {
    const seg = t.split(` ${hoegye} `)[1];
    if (!seg) continue;
    for (const gb of ['일반예산', '사업예산', '이월예산', '수입대체예산', '배정예산', '일괄배정예산']) {
      const m = new RegExp(`${gb} ([\\d,]+) ([\\d,]+) ([\\d,]+) ([\\d,]+)`).exec(seg);
      if (m) table.push({ hoegye, yesanGb: gb, income: toNumber(m[1]), incomePrev: toNumber(m[2]), expense: toNumber(m[3]), expensePrev: toNumber(m[4]) });
    }
  }
  const status = /(전자결재[^.©]*\.)/.exec(t)?.[1] || null;
  return { table: table.filter((r, i, a) => a.findIndex((x) => x.hoegye === r.hoegye && x.yesanGb === r.yesanGb) === i), status };
}

// ── 화면 조작 ────────────────────────────────────────────────

async function openCCB010(env, deptCode) {
  const { context, onLog = noop } = env;
  const page = await context.newPage();
  await page.setViewportSize({ width: 1900, height: 1100 });
  await ensureLogin(page, { onLog });
  if (deptCode) await switchIdentity(page, deptCode, { onLog, optional: true });
  for (let t = 0; t < 30000; t += 500) { // 레거시 SSO 핸드셰이크(.UWINAuthCookie) — 없으면 빈 페이지로 튕긴다
    if ((await context.cookies(BASE)).some((c) => c.name === '.UWINAuthCookie')) break;
    await page.waitForTimeout(500);
  }
  for (let attempt = 1; attempt <= 4; attempt++) {
    await page.goto(CCB010_URL, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(noop);
    const ok = await page.locator('#CP1_txthoegye_yy_I').first().waitFor({ state: 'attached', timeout: 15000 }).then(() => true).catch(() => false);
    if (ok) break;
    if (attempt === 4) throw new Error('예산신청(G) 화면 진입 실패 — 메뉴 권한 또는 세션을 확인하세요');
    onLog(`진입 튕김(${page.url().slice(0, 60)}) — 재시도 ${attempt}`);
    await page.waitForTimeout(2500);
  }
  await page.waitForTimeout(1500);
  const cur = await page.evaluate(() => ({ dept: txtYesanSosogCd.GetValue(), deptNm: txtYesanSosogNm.GetValue(), yy: txthoegye_yy.GetText(), jageob: ddlYesanJageob_gb.GetText() }));
  if (deptCode && cur.dept && String(cur.dept) !== String(deptCode)) {
    throw new Error(`화면의 예산부서(${cur.dept})가 요청 부서(${deptCode})와 다름 — 신분·부서코드를 확인하세요`);
  }
  return { page, cur };
}

const bodyText = (page) => page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));

async function readGrid(page) {
  const raw = await page.evaluate(() => [...document.querySelectorAll('#CP1_YesanSincheongPanel_gridView tr[id*=DXDataRow]')]
    .map((r) => [...r.cells].map((c) => c.innerText.replace(/\s+/g, ' ').trim())));
  return parseGridRows(raw);
}

async function readReport(env, page, jageob) {
  const onLog = env.onLog || noop;
  await page.locator('#CP1_tabYesanPrint').click();
  await page.waitForTimeout(2000);
  const printJag = await page.evaluate(() => {
    const k = Object.keys(window).find((x) => /ddlYesanJageob_gb_print$/.test(x));
    return k ? window[k].GetText() : null;
  });
  if (printJag && printJag !== jageob) throw new Error(`인쇄 탭의 예산작업구분(${printJag})이 조회 조건(${jageob})과 다름 — 화면에서 확인하세요`);
  onLog('예산신청서 리포트 열기');
  const popP = env.context.waitForEvent('page', { timeout: 30000 });
  await page.locator('#btnPrint').click();
  const rpt = await popP;
  try {
    await rpt.waitForLoadState('domcontentloaded').catch(noop);
    if (!rpt.url().startsWith(REPORT_HOST)) throw new Error(`예상하지 못한 리포트 주소: ${rpt.url().slice(0, 80)}`);
    let total = 0;
    for (let t = 0; t < 60 && !total; t++) {
      await sleep(1000);
      const ready = await rpt.evaluate(() => (document.getElementById('UbiHTMLViewer_previewframe')?.innerText || '').includes('신청금액')).catch(() => false);
      if (ready) total = Number((/(\d+)/.exec(await rpt.evaluate(() => document.getElementById('UbiHTMLViewerUbiToolbarButton_TotalPageText')?.innerText || '')) || [])[1] || 1);
    }
    if (!total) throw new Error('예산신청서 리포트가 표시되지 않았습니다(60초) — UWIN 리포트 서버 상태를 확인하세요');
    if (total > 60) throw new Error(`리포트가 ${total}쪽입니다 — 60쪽까지만 읽습니다. UWIN 화면에서 직접 확인하세요`);
    const svgCount = () => rpt.evaluate(() => document.querySelectorAll('#UbiHTMLViewer_previewframe svg').length);
    for (let pg = 2; pg <= total; pg++) {
      await throttleGate('action');
      await rpt.evaluate((n) => document.getElementById(`UbiHTMLViewerPageOption_${n}`)?.click(), pg);
      for (let t = 0; t < 40 && (await svgCount()) < pg; t++) await sleep(1000);
      if ((await svgCount()) < pg) throw new Error(`리포트 ${pg}/${total}쪽을 읽지 못했습니다`);
      onLog(`리포트 ${pg}/${total}쪽`);
    }
    await sleep(1500);
    const cells = await rpt.evaluate(() => [...document.querySelectorAll('#UbiHTMLViewer_previewframe svg')].flatMap((sv, si) => {
      const sb = sv.getBoundingClientRect();
      return [...sv.querySelectorAll('text')].map((e) => {
        const r = e.getBoundingClientRect();
        return { sv: si, l: Math.round(r.left - sb.left), t: Math.round(r.top - sb.top), text: e.textContent.replace(/\s+/g, ' ').trim() };
      }).filter((x) => x.text);
    }));
    return { pages: total, ...parseReportCells(cells) };
  } finally {
    await rpt.close().catch(noop);
  }
}

/**
 * 예산신청 내역 조회.
 * @param opts {deptCode, yy?: '2027', jageob?: '본예산 신청', detail?: boolean(기본 true — 리포트로 적요까지)}
 */
export async function queryRequest(env, opts = {}) {
  const onLog = env.onLog || noop;
  if (opts.yy && !/^\d{4}$/.test(String(opts.yy))) throw new Error('yy는 4자리 연도');
  const jageob = opts.jageob || '본예산 신청';
  if (!JAGEOB.includes(jageob)) throw new Error(`jageob은 ${JAGEOB.join('·')} 중 하나`);
  let page = null;
  try {
    const o = await openCCB010(env, opts.deptCode); page = o.page;
    const yy = String(opts.yy || o.cur.yy);
    if (yy !== o.cur.yy || jageob !== o.cur.jageob) {
      await throttleGate('input');
      await page.evaluate(({ y, j }) => {
        txthoegye_yy.SetText(y);
        const i = [...Array(ddlYesanJageob_gb.GetItemCount())].findIndex((_, k) => ddlYesanJageob_gb.GetItem(k).text === j);
        if (i >= 0) ddlYesanJageob_gb.SetSelectedIndex(i);
      }, { y: yy, j: jageob });
      onLog(`${yy}년 ${jageob} 조회`);
      await page.locator('#CP1_btnRetrieve').click();
      await page.waitForLoadState('domcontentloaded').catch(noop);
      await page.waitForTimeout(3000);
    }
    const now = await page.evaluate(() => ({ yy: txthoegye_yy.GetText(), jageob: ddlYesanJageob_gb.GetText() }));
    if (now.yy !== yy || now.jageob !== jageob) throw new Error(`조회 조건이 반영되지 않음(화면: ${now.yy} ${now.jageob})`);
    const head = await bodyText(page);
    const sums = /금년도 수입합계 지출합계 전년도 수입합계 지출합계 ([\d,]+) ([\d,]+) ([\d,]+) ([\d,]+)/.exec(head);
    const period = /예산작업기간 - (.+? : [\d. ]+~ [\d. ]+\d)/.exec(head)?.[1] || null;
    const grid = await readGrid(page);
    await page.locator('#CP1_tabYesanYoGu').click();
    await page.waitForTimeout(2500);
    const yogu = parseYoguText(await bodyText(page));
    const out = {
      yy, jageob, deptCode: o.cur.dept, deptName: o.cur.deptNm, period,
      screenTotals: sums ? { income: toNumber(sums[1]), expense: toNumber(sums[2]), incomePrev: toNumber(sums[3]), expensePrev: toNumber(sums[4]) } : null,
      yogu, grid,
    };
    if (opts.detail !== false) {
      out.report = await readReport(env, page, jageob);
      if (!out.report.check.ok) onLog('리포트 합계 대조 불일치 — 리포트 양식이 바뀌었을 수 있음(check 확인)');
    }
    return out;
  } catch (error) {
    error.screenshot = await saveFailureShot(page, 'yesansincheong');
    throw error;
  } finally {
    await page?.close().catch(noop);
  }
}

// ── CLI 진입 ─────────────────────────────────────────────────
export async function runQuery(opts, { onLog = noop } = {}) {
  const { browser, context, dialogs } = await launch({ dialogPolicy: 'dismiss' });
  try {
    const r = await queryRequest({ context, dialogs, onLog }, opts);
    emitResult({ ok: true, ...r });
  } catch (error) {
    await failExit({ name: 'yesansincheong', error, dialogs });
  } finally {
    await browser.close().catch(noop);
  }
}
