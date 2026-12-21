// ─────────────────────────────────────────────────────────────
//  예산대비집행실적조회(G) [CCF004] — 산출근거별 예산·추산·잔액 + 추산내역(드릴다운). 읽기 전용.
//  일반행정 > 예산관리 > 예산집행관리 > 예산대비집행실적조회(G)
//
//  화면 사실 [L3: 2026-11-20 — 데이터 폴더 recon-map/l3/CCF004-notes.md]
//   - 화면에는 결과 그리드가 없다. "조회"는 인쇄 버튼이다 (사용자 확인):
//       학부 예산      = [인쇄(산출근거별) 원단위]      → 리포트 CCF004_P_02
//       받은 예산      = [인쇄(예산집행부서등록현황)]   → 리포트 CCF004_P_03 (머리에 준 부서 "예산부서명")
//   - 인쇄 버튼은 새 창으로 UbiReport HTML 뷰어를 연다. 11-20 L3 때 셀은 div.textitem(절대 좌표 left/top),
//     쪽마다 div#UbiHTMLViewer_previewpage_N_*. 11-25 무렵부터는 SVG(아래 「SVG 판 파서」) — 둘 다 읽는다.
//     쪽 이동은 숨은 목록 #UbiHTMLViewerPageOption_N.
//   - 한 산출근거 = 2줄 묶음: 윗줄(회계·수지·국책재원·단위사업코드·예산구분·계정과목·적요·예산·추산·잔액)
//     아랫줄(사업·단위사업명·세목·집행률). 적요 칸이 두 줄 높이로 묶음의 범위를 정한다.
//   - 추산금액 셀의 링크 = reportOpen("GEFF/BUDG/","CCF03P_01_12","<파라미터>") → Report.jsp 새 창
//     "추산내역(산출근거별)": 순번·결의서/구매요구번호(연번)·적요·추산일자·추산금액 + 합계.
//   - 인쇄·엑셀 외에 누르는 것은 없다. 리포트 서버 URL은 화면 링크가 주는 값만 연다(임의 URL 금지).
// ─────────────────────────────────────────────────────────────
import { launch, ensureLogin, switchIdentity, saveFailureShot, emitResult, failExit } from './uwin.js';
import { throttleGate } from './throttle.js';

const BASE = 'https://uwin.ulsan.ac.kr';
export const CCF004_URL = BASE + '/GUWIN/GEFF/GBUDG/F/CCF004.aspx?&UWIN_CD=H&SYSTEM_CD=C&seq=1&pid=CFCCF004&IS_ADMIN=1';
const REPORT_HOST = 'http://ubireport.ulsan.ac.kr:8080';
const USAGE_REPORT = { path: 'GEFF/BUDG/', rptnm: 'CCF03P_01_12' };

export const KINDS = {
  학부: { button: '인쇄(산출근거별) 원단위', rpt: 'CCF004_P_02' },
  받은예산: { button: '인쇄(예산집행부서등록현황)', rpt: 'CCF004_P_03' },
};

const noop = () => {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── 순수 파서 (셀 배열 → 행) — 테스트: test/jiphaeng.test.js ──────
//  cell = { pg, l, t, w, h, text, href }

export function toNumber(s) {
  const v = String(s ?? '').replace(/[,\s원]/g, '');
  if (!v || v === '-') return null;
  const neg = /^\(.*\)$/.test(v) || v.startsWith('-');
  const n = Number(v.replace(/[()-]/g, ''));
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}

const codeName = (s) => {
  const m = /^\(([^)]*)\)\s*(.*)$/.exec(String(s || '').trim());
  return m ? { code: m[1], name: m[2] } : { code: null, name: String(s || '').trim() || null };
};

export function parseUsageHref(href) {
  const m = /reportOpen\(\s*(?:&quot;|")([^"&]*)(?:&quot;|")\s*,\s*(?:&quot;|")([^"&]*)(?:&quot;|")\s*,\s*(?:&quot;|")([^"&]*)(?:&quot;|")\s*\)/.exec(String(href || ''));
  if (!m) return null;
  return { path: m[1], rptnm: m[2], params: m[3] };
}

/** 리포트 머리행에서 열 이름 → x 범위 */
function columnMap(pageCells, names) {
  const cols = {};
  for (const name of names) {
    const h = pageCells.find((c) => c.text === name);
    if (h) cols[name] = { l: h.l, r: h.l + h.w, t: h.t, b: h.t + h.h };
  }
  return cols;
}
const colOf = (cols, c) => Object.keys(cols).find((k) => c.l >= cols[k].l - 2 && c.l < cols[k].r - 2);

const byPage = (cells) => {
  const m = new Map();
  for (const c of cells) { if (!m.has(c.pg)) m.set(c.pg, []); m.get(c.pg).push(c); }
  return [...m.entries()].sort((a, b) => a[0] - b[0]);
};

const STATUS_COLS = ['회계 구분', '수지', '국책재원', '단위사업', '예산 구분', '계정과목', '산출근거번호 및 적요', '산출별 예산금액', '산출별 추산금액', '산출별 잔액'];

/** 예산대비 집행실적(산출근거별) 리포트 셀 → { title, dept, budgetDept[], rows[] } */
export function parseStatusCells(cells) {
  const rows = [];
  let title = null; let dept = null; const budgetDepts = new Set();
  for (const [pg, pc] of byPage(cells)) {
    title ||= pc.find((c) => /예산대비 집행 실적/.test(c.text))?.text || null;
    const d = pc.find((c) => /^(예산집행부서명|부서명)\s*:/.test(c.text));
    if (d) dept ||= codeName(d.text.split(':')[1]);
    const bdCell = pc.find((c) => /^예산부서명\s*:/.test(c.text));
    const budgetDept = bdCell ? codeName(bdCell.text.split(':')[1]) : null;
    if (budgetDept) budgetDepts.add(`${budgetDept.code} ${budgetDept.name}`);
    const cols = columnMap(pc, STATUS_COLS);
    const jcol = cols['산출근거번호 및 적요'];
    if (!jcol) continue;
    const headBottom = Math.max(...Object.values(cols).map((c) => c.b)) + 20; // 2단 머리행(사업·세목·집행률)까지
    const used = new Set();
    const anchors = pc.filter((c) => c.t >= headBottom - 20 && colOf(cols, c) === '산출근거번호 및 적요' && /^\(\d{3}\)/.test(c.text))
      .sort((a, b) => a.t - b.t);
    for (const a of anchors) {
      const band = pc.filter((c) => c.t >= a.t && c.t < a.t + a.h - 1 && !used.has(c));
      band.forEach((c) => used.add(c));
      const g = {};
      for (const c of band.sort((x, y) => x.t - y.t)) { const k = colOf(cols, c); if (k) (g[k] ||= []).push(c); }
      const v = (k, i = 0) => g[k]?.[i]?.text ?? null;
      const jg = codeName(a.text);
      const gw = codeName(v('계정과목', 0)); const sm = codeName(v('계정과목', 1));
      const dn = codeName(v('단위사업', 0));
      const rate = /^\((.*)\)$/.exec(v('산출별 잔액', 1) || '');
      rows.push({
        page: pg,
        budgetDept: budgetDept || undefined,
        hoegye: v('회계 구분'), suji: v('수지', 0), saeob: v('수지', 1), gukchaek: v('국책재원'),
        danwi: dn.code, danwiNm: v('단위사업', 1),
        yesanGb: v('예산 구분'),
        gwamog: gw.code, gwamogNm: gw.name, semog: sm.code, semogNm: sm.name,
        account: gw.code && sm.code ? `${gw.code}-${sm.code}` : null,
        sanchulNo: jg.code, jeogyo: jg.name,
        budget: toNumber(v('산출별 예산금액')),
        estimated: toNumber(v('산출별 추산금액')),
        balance: toNumber(v('산출별 잔액', 0)),
        rate: rate ? rate[1] : null,
        usage: parseUsageHref(g['산출별 추산금액']?.[0]?.href) || undefined,
      });
    }
  }
  return { title, dept, budgetDepts: [...budgetDepts], rows };
}

const USAGE_COLS = ['순번', '결의서/구매요구번호 (연번)', '적요', '추산일자', '추산금액'];

/** 추산내역(산출근거별) 리포트 셀 → { title, items[], total } */
export function parseUsageCells(cells) {
  const items = []; let total = null; let title = null;
  for (const [, pc] of byPage(cells)) {
    title ||= pc.find((c) => /추산내역/.test(c.text))?.text || null;
    const cols = columnMap(pc, USAGE_COLS);
    if (!cols['순번']) continue;
    const top = cols['순번'].b - 2;
    const lines = new Map();
    for (const c of pc.filter((x) => x.t >= top)) { if (!lines.has(c.t)) lines.set(c.t, []); lines.get(c.t).push(c); }
    for (const [, lc] of [...lines.entries()].sort((a, b) => a[0] - b[0])) {
      const g = {}; for (const c of lc) { const k = colOf(cols, c); if (k) g[k] = c.text; }
      if (/^합\s*계$/.test(lc.find((c) => c.l < (cols['적요']?.l ?? 300))?.text || '')) { total = toNumber(g['추산금액']); continue; }
      if (!/^\d+$/.test(g['순번'] || '')) continue;
      items.push({ seq: Number(g['순번']), docNo: g['결의서/구매요구번호 (연번)'] || null, jeogyo: g['적요'] || null, date: g['추산일자'] || null, amount: toNumber(g['추산금액']) });
    }
  }
  return { title, items, total };
}

// ── SVG 판 파서 (2026-11-25 무렵부터 UbiReport가 div.textitem 대신 SVG로 그린다) ──
//  [L3 2026-12-07] 쪽마다 svg 하나(부모 #UbiHTMLViewer_preview_N). 글자는 <text> — 칸이 아니라 글자 상자라
//  숫자는 오른쪽 맞춤이고 긴 적요는 두 줄로 나뉜다. 머리행 칸은 <rect>(열의 x 범위), 추산금액 링크는
//  금액 칸 위의 <rect onclick="reportOpen(...)">. 좌표는 각 svg 기준.
//  svg = { texts: [{ pg, l, t, w, h, text }], rects: [{ pg, l, t, w, h, onclick }] }

const squash = (s) => String(s || '').replace(/\s+/g, '');
const cx = (e) => e.l + e.w / 2;
const cy = (e) => e.t + e.h / 2;
const inside = (e, r) => cx(e) >= r.l && cx(e) < r.l + r.w && cy(e) >= r.t && cy(e) < r.t + r.h;
const joinText = (ts) => [...ts].sort((a, b) => a.t - b.t || a.l - b.l).map((x) => x.text).join('').replace(/\s+/g, ' ').trim();
const footerTop = (tx) => Math.min(...tx.filter((x) => /UWIN|^\s*\d+\s*\/\s*\d+\s*$/.test(x.text)).map((x) => x.t), Infinity);

/** 머리행: 기준 글자가 든 rect와 같은 높이에서 시작하는 rect들 → { cols: [{ key, l, r }], bottom } (이름 = rect 안 글자) */
function svgColumns(texts, rects, anchorText, names) {
  const a = texts.find((x) => squash(x.text) === squash(anchorText));
  const ar = a && rects.find((r) => !r.onclick && inside(a, r));
  if (!ar) return null;
  const cols = [];
  for (const r of rects.filter((x) => !x.onclick && Math.abs(x.t - ar.t) <= 3)) {
    const label = squash(joinText(texts.filter((x) => inside(x, r))));
    const key = Object.keys(names).find((k) => label === squash(k));
    if (key) cols.push({ key: names[key], l: r.l, r: r.l + r.w });
  }
  const bottom = Math.max(...rects.filter((r) => !r.onclick && r.t >= ar.t - 3 && r.t < ar.t + ar.h).map((r) => r.t + r.h));
  return { cols, bottom };
}
const colKey = (cols, e) => cols.find((c) => cx(e) >= c.l && cx(e) < c.r)?.key;

const STATUS_SVG_COLS = {
  '회계 구분': 'hoegye', '수지': 'suji', '국책재원': 'gukchaek', '단위사업': 'danwi', '예산 구분': 'yesanGb', '계정과목': 'gwamog',
  '산출근거번호 및 적요': 'jeogyo', '산출별 예산금액': 'budget', '산출별 추산금액': 'estimated', '산출별 잔액': 'balance',
};

/** 예산대비 집행실적(산출근거별) SVG → parseStatusCells와 같은 모양 */
export function parseStatusSvg(svg) {
  const rows = [];
  let title = null; let dept = null; const budgetDepts = new Set();
  for (const pg of [...new Set(svg.texts.map((x) => x.pg))].sort((a, b) => a - b)) {
    const tx = svg.texts.filter((x) => x.pg === pg); const rc = svg.rects.filter((x) => x.pg === pg);
    title ||= tx.find((c) => /예산대비 집행 실적/.test(c.text))?.text.trim() || null;
    const d = tx.find((c) => /^\s*(예산집행부서명|부서명)\s*:/.test(c.text));
    if (d) dept ||= codeName(d.text.split(':')[1]);
    const bdCell = tx.find((c) => /^\s*예산부서명\s*:/.test(c.text));
    const budgetDept = bdCell ? codeName(bdCell.text.split(':')[1]) : null;
    if (budgetDept) budgetDepts.add(`${budgetDept.code} ${budgetDept.name}`);
    const head = svgColumns(tx, rc, '산출근거번호 및 적요', STATUS_SVG_COLS);
    if (!head) continue;
    const foot = footerTop(tx);
    const body = tx.filter((x) => x.t >= head.bottom - 2 && x.t < foot - 4).map((x) => ({ ...x, key: colKey(head.cols, x) })).filter((x) => x.key);
    // 행 기준 = 예산구분 칸(늘 한 줄이고 세로 가운데). 적요는 줄 수에 따라 위치가 달라 기준으로 못 쓴다.
    const centers = body.filter((x) => x.key === 'yesanGb').map(cy).sort((a, b) => a - b);
    centers.forEach((c, i) => {
      const lo = i ? (centers[i - 1] + c) / 2 : c - 34;
      const hi = i + 1 < centers.length ? (c + centers[i + 1]) / 2 : c + 34;
      const band = body.filter((x) => cy(x) >= lo && cy(x) < hi);
      const col = (k) => band.filter((x) => x.key === k);
      const all = (k) => joinText(col(k)) || null;
      const upper = (k) => joinText(col(k).filter((x) => cy(x) < c)) || null; // 2단 칸(수지/사업, 계정과목/세목, 잔액/집행률, 단위사업 코드/이름)
      const lower = (k) => joinText(col(k).filter((x) => cy(x) >= c)) || null;
      const jg = /^\((\d{3})\)\s*(.*)$/.exec(all('jeogyo') || '');
      if (!jg) return;
      const gw = codeName(upper('gwamog')); const sm = codeName(lower('gwamog'));
      const rate = /^\((.*)\)$/.exec(lower('balance') || '');
      const link = rc.find((r) => /reportOpen/.test(r.onclick) && cy(r) >= lo && cy(r) < hi);
      rows.push({
        page: pg,
        budgetDept: budgetDept || undefined,
        hoegye: all('hoegye'), suji: upper('suji'), saeob: lower('suji'), gukchaek: all('gukchaek'),
        danwi: codeName(upper('danwi')).code, danwiNm: lower('danwi'),
        yesanGb: all('yesanGb'),
        gwamog: gw.code, gwamogNm: gw.name, semog: sm.code, semogNm: sm.name,
        account: gw.code && sm.code ? `${gw.code}-${sm.code}` : null,
        sanchulNo: jg[1], jeogyo: jg[2],
        budget: toNumber(all('budget')),
        estimated: toNumber(all('estimated')),
        balance: toNumber(upper('balance')),
        rate: rate ? rate[1] : null,
        usage: parseUsageHref(link?.onclick) || undefined,
      });
    });
  }
  return { title, dept, budgetDepts: [...budgetDepts], rows };
}

const USAGE_SVG_COLS = { '순번': 'seq', '결의서/구매요구번호 (연번)': 'docNo', '적요': 'jeogyo', '추산일자': 'date', '추산금액': 'amount' };

/** 추산내역(산출근거별) SVG → parseUsageCells와 같은 모양. 행 기준 = 순번 칸(세로 가운데) */
export function parseUsageSvg(svg) {
  const items = []; let total = null; let title = null;
  for (const pg of [...new Set(svg.texts.map((x) => x.pg))].sort((a, b) => a - b)) {
    const tx = svg.texts.filter((x) => x.pg === pg); const rc = svg.rects.filter((x) => x.pg === pg);
    title ||= tx.find((c) => /추산내역/.test(c.text))?.text.trim() || null;
    const head = svgColumns(tx, rc, '추산금액', USAGE_SVG_COLS);
    if (!head) continue;
    const foot = footerTop(tx);
    const body = tx.filter((x) => x.t >= head.bottom - 2 && x.t < foot - 4).map((x) => ({ ...x, key: colKey(head.cols, x) }));
    const sumCell = body.find((x) => /^합\s*계$/.test(x.text.trim()));
    const end = sumCell ? sumCell.t - 2 : foot;
    const seqs = body.filter((x) => x.key === 'seq' && /^\d+$/.test(x.text.trim()) && x.t < end).sort((a, b) => a.t - b.t);
    const centers = seqs.map(cy);
    centers.forEach((c, i) => {
      const lo = i ? (centers[i - 1] + c) / 2 : head.bottom - 2;
      const hi = i + 1 < centers.length ? (c + centers[i + 1]) / 2 : end;
      const v = (k) => joinText(body.filter((x) => x.key === k && cy(x) >= lo && cy(x) < hi)) || null;
      items.push({ seq: Number(seqs[i].text.trim()), docNo: v('docNo'), jeogyo: v('jeogyo'), date: v('date'), amount: toNumber(v('amount')) });
    });
    if (sumCell) {
      const amt = body.filter((x) => x.key === 'amount' && Math.abs(cy(x) - cy(sumCell)) < 12);
      if (amt.length) total = toNumber(joinText(amt));
    }
  }
  const seen = new Set(); // 여러 쪽이면 같은 순번이 다시 그려질 수 있다
  return { title, items: items.filter((x) => !seen.has(x.seq) && seen.add(x.seq)), total };
}

// ── 화면 조작 ────────────────────────────────────────────────
/** 리포트 창의 글자 — div.textitem 판이면 { mode:'div', cells }, SVG 판이면 { mode:'svg', texts, rects } */
const readReport = (page) => page.evaluate(() => {
  const divs = [...document.querySelectorAll('div.textitem[id^="UbiHTMLViewer_previewpage_"]')];
  if (divs.length) {
    return { mode: 'div', cells: divs.map((e) => {
      const m = /previewpage_(\d+)_/.exec(e.id);
      const a = e.querySelector('a');
      return {
        pg: Number(m?.[1] || 0), l: parseInt(e.style.left, 10) || 0, t: parseInt(e.style.top, 10) || 0,
        w: parseInt(e.style.width, 10) || 0, h: parseInt(e.style.height, 10) || 0,
        text: (e.innerText || '').replace(/\s+/g, ' ').trim(), href: a ? a.getAttribute('href') || '' : '',
      };
    }) };
  }
  const texts = []; const rects = [];
  for (const sv of document.querySelectorAll('svg')) {
    const m = /preview_(\d+)$/.exec(sv.parentElement?.id || '');
    if (!m) continue;
    const pg = Number(m[1]); const b = sv.getBoundingClientRect();
    const box = (e) => { const r = e.getBoundingClientRect(); return { pg, l: Math.round(r.left - b.left), t: Math.round(r.top - b.top), w: Math.round(r.width), h: Math.round(r.height) }; };
    for (const e of sv.querySelectorAll('text')) if (e.textContent.trim()) texts.push({ ...box(e), text: e.textContent });
    for (const e of sv.querySelectorAll('rect')) rects.push({ ...box(e), onclick: e.getAttribute('onclick') || '' });
  }
  return { mode: 'svg', texts, rects };
});
const pageItems = (r, pg) => (r.mode === 'div' ? r.cells : r.texts).filter((c) => c.pg === pg);

/** 뷰어가 쪽 pg를 그릴 때까지 대기 → 그때의 리포트 글자 전체 */
async function waitPage(page, pg, ms = 40000) {
  for (let t = 0; t < ms; t += 1000) {
    const r = await readReport(page).catch(() => null);
    if (r && pageItems(r, pg).length > 5) return r;
    await sleep(1000);
  }
  return null;
}

/** 열린 리포트 창의 전 쪽을 그린다 (쪽 이동은 숨은 쪽 목록 클릭 — 중앙 스로틀 관문을 직접 거친다).
 *  SVG 판은 쪽을 옮겨도 앞 쪽 svg가 남고 다음 쪽 몇 장을 미리 그리므로, 이미 그려진 쪽은 건너뛴다. */
async function collectAllPages(page, onLog, maxPages = 60) {
  let r = await waitPage(page, 1);
  if (!r) throw new Error('리포트가 표시되지 않았습니다(40초) — UWIN 리포트 서버 상태를 확인하세요');
  const pm = pageItems(r, 1).map((c) => /^\s*1\s*\/\s*(\d+)\s*$/.exec(c.text)).find(Boolean);
  const total = pm ? Number(pm[1]) : 1;
  if (total > maxPages) throw new Error(`리포트가 ${total}쪽입니다 — ${maxPages}쪽까지만 읽습니다. UWIN 화면에서 직접 확인하세요`);
  const divCells = r.mode === 'div' ? [...pageItems(r, 1)] : null;
  for (let pg = 2; pg <= total; pg++) {
    if (r.mode === 'svg' && pageItems(r, pg).length > 5) continue;
    await throttleGate('action');
    const moved = await page.evaluate((n) => { const a = document.getElementById(`UbiHTMLViewerPageOption_${n}`); if (!a) return false; a.click(); return true; }, pg);
    if (!moved) await page.locator('#UbiHTMLViewerUbiToolbarButton_NextButton').click();
    r = await waitPage(page, pg);
    if (!r) throw new Error(`리포트 ${pg}/${total}쪽을 읽지 못했습니다`);
    onLog(`리포트 ${pg}/${total}쪽`);
    if (divCells) divCells.push(...pageItems(r, pg)); // div 판은 지금 쪽만 화면에 있다
  }
  return r.mode === 'div' ? { mode: 'div', cells: divCells, pages: total } : { mode: 'svg', svg: r, pages: total };
}

async function openCCF004(env, deptCode) {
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
    await page.goto(CCF004_URL, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(noop);
    const ok = await page.locator('#CP1_txtYesanSosogCd_I').first().waitFor({ state: 'attached', timeout: 15000 }).then(() => true).catch(() => false);
    if (ok) break;
    if (attempt === 4) throw new Error('예산대비집행실적조회(G) 화면 진입 실패 — 메뉴 권한 또는 세션을 확인하세요');
    onLog(`진입 튕김(${page.url().slice(0, 60)}) — 재시도 ${attempt}`);
    await page.waitForTimeout(2500);
  }
  await page.waitForTimeout(1500);
  const cur = await page.evaluate(() => ({ dept: txtYesanSosogCd.GetValue(), deptNm: txtYesanSosogNm.GetValue(), yy: txthoegye_yy.GetText() })).catch(() => ({}));
  if (deptCode && cur.dept && String(cur.dept) !== String(deptCode)) {
    throw new Error(`화면의 예산부서(${cur.dept})가 요청 부서(${deptCode})와 다름 — 신분·부서코드를 확인하세요`);
  }
  return { page, cur };
}

/**
 * 산출근거별 예산·추산·잔액
 * @param opts {deptCode?, kind: '학부'|'받은예산', yy?: '2026', suji?: '지출'|'수입'}
 */
export async function queryStatus(env, opts = {}) {
  const onLog = env.onLog || noop;
  const kind = opts.kind || '학부';
  const K = KINDS[kind]; if (!K) throw new Error(`kind는 ${Object.keys(KINDS).join('·')} 중 하나`);
  if (opts.yy && !/^\d{4}$/.test(String(opts.yy))) throw new Error('yy는 4자리 연도');
  let page = null; let rpt = null;
  try {
    const o = await openCCF004(env, opts.deptCode); page = o.page;
    if (opts.yy && String(opts.yy) !== o.cur.yy) {
      await throttleGate('input');
      await page.evaluate((y) => txthoegye_yy.SetText(y), String(opts.yy));
    }
    if (opts.suji === '수입') {
      await throttleGate('input');
      await page.evaluate(() => ddlsuji_gb.SetValue('H01001'));
    }
    onLog(`${kind} 예산 리포트 열기 (${K.button})`);
    const popP = env.context.waitForEvent('page', { timeout: 30000 });
    await page.getByText(K.button, { exact: true }).first().click();
    rpt = await popP;
    await rpt.waitForLoadState('domcontentloaded').catch(noop);
    if (!rpt.url().startsWith(REPORT_HOST)) throw new Error(`예상하지 못한 리포트 주소: ${rpt.url().slice(0, 80)}`);
    const got = await collectAllPages(rpt, onLog);
    const { pages } = got;
    const parsed = got.mode === 'svg' ? parseStatusSvg(got.svg) : parseStatusCells(got.cells);
    const allText = got.mode === 'svg' ? got.svg.texts : got.cells;
    if (!parsed.rows.length && !allText.some((c) => /자료가 없|데이터가 없/.test(c.text))) {
      onLog('리포트에서 산출근거 행을 찾지 못함 — 빈 리포트이거나 양식이 바뀌었을 수 있음');
    }
    return { kind, yy: opts.yy || o.cur.yy, suji: opts.suji || '지출', deptCode: o.cur.dept, deptName: o.cur.deptNm, pages, ...parsed };
  } catch (error) {
    error.screenshot = await saveFailureShot(rpt || page, 'jiphaeng-status');
    throw error;
  } finally {
    await rpt?.close().catch(noop);
    await page?.close().catch(noop);
  }
}

/** 추산내역(드릴다운). usage = queryStatus 행의 usage {path, rptnm, params} */
export async function queryUsage(env, usage) {
  const onLog = env.onLog || noop;
  if (!usage || usage.path !== USAGE_REPORT.path || usage.rptnm !== USAGE_REPORT.rptnm || !/^[\w,]+$/.test(String(usage.params || ''))) {
    throw new Error('추산내역 파라미터가 올바르지 않습니다 — budget_status(집행실적 조회) 결과의 행으로만 조회합니다');
  }
  let page = null;
  try {
    page = await env.context.newPage();
    await page.setViewportSize({ width: 1700, height: 1100 });
    const url = `${REPORT_HOST}/Report.jsp?path=${encodeURIComponent(usage.path)}&rptnm=${encodeURIComponent(usage.rptnm)}&params=${encodeURIComponent(usage.params)}`;
    onLog('추산내역 리포트 열기');
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    const got = await collectAllPages(page, onLog);
    return { pages: got.pages, ...(got.mode === 'svg' ? parseUsageSvg(got.svg) : parseUsageCells(got.cells)) };
  } catch (error) {
    error.screenshot = await saveFailureShot(page, 'jiphaeng-usage');
    throw error;
  } finally {
    await page?.close().catch(noop);
  }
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
export const runStatus = (opts, { onLog = noop } = {}) => run('jiphaeng-status', (env) => queryStatus({ ...env, onLog }, opts));
export const runUsage = (params, { onLog = noop } = {}) => run('jiphaeng-usage', (env) => queryUsage({ ...env, onLog }, { ...USAGE_REPORT, params }));
