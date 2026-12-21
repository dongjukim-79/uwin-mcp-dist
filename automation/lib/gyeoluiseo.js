// ─────────────────────────────────────────────────────────────
//  결의서내역 (CDB30S) 조회 플로우 — 읽기 전용
//  셀렉터·함정: docs/recon-uwin.md 12차 정찰 확정 (2026-08-28)
//
//  함정: 직접 URL 진입이 셸로 튕김 — 같은 계열(CDB29U)을 먼저 열고 진입 (경유 패턴)
// ─────────────────────────────────────────────────────────────
import { launch, ensureLogin, switchIdentity, saveFailureShot, emitResult, failExit } from './uwin.js';
import { LIST_URL as CDB29U_URL } from './jeonghyeong.js';

export const LIST_URL = 'https://uwin.ulsan.ac.kr/GEFF/ACNT/B/CDB30S.aspx?&UWIN_CD=H&SYSTEM_CD=C&seq=1&pid=DBCDB30S&IS_ADMIN=1';

async function openScreen(page, onLog) {
  for (let i = 0; i < 3; i++) {
    await page.goto(LIST_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2000);
    if (await page.locator('#CP1_btnRetrieve').count()) return;
    onLog(`결의서내역 진입 튕김 — 경유(CDB29U) 후 재시도 ${i + 1}`);
    await page.goto(CDB29U_URL, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(2000);
  }
  throw new Error('결의서내역(CDB30S) 진입 실패 — 셸로 계속 튕김');
}

/**
 * 결의서내역 조회. opts: { dept?(발의부서 신분 코드 — 미지정 시 현재 신분), fromDate?, toDate? (YYYY.MM.DD), keyword?(적요) }
 * @returns {{count, headers, rows: string[][]}}
 */
export async function queryGyeoluiseo(env, opts = {}) {
  const { context } = env;
  const onLog = env.onLog || (() => {});
  const dept = opts.dept ? String(opts.dept) : null;
  let page = null;
  try {
    page = await context.newPage();
    await ensureLogin(page, { onLog });
    if (dept) await switchIdentity(page, dept, { onLog, optional: true });
    await openScreen(page, onLog);

    const norm = (d) => String(d || '').replaceAll('-', '.');
    if (opts.fromDate) await page.fill('#CP1_dpkFrBaluiDt_dateTextBox', norm(opts.fromDate));
    if (opts.toDate) await page.fill('#CP1_dpkToBaluiDt_dateTextBox', norm(opts.toDate));
    if (opts.keyword) await page.fill('#CP1_txtJeogyo', String(opts.keyword));

    onLog('[조회] 클릭');
    await page.click('#CP1_btnRetrieve');
    await page.waitForLoadState('load', { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(2000);

    // 결과 그리드: 행이 가장 많은 데이터 테이블을 채택 (헤더 행 + 데이터 행)
    const grid = await page.evaluate(() => {
      let best = null;
      for (const t of document.querySelectorAll('table')) {
        if (t.rows.length < 2) continue;
        const headers = [...(t.rows[0]?.cells || [])].map((c) => c.innerText.replace(/\s+/g, ' ').trim());
        if (!headers.filter(Boolean).length) continue;
        if (!best || t.rows.length > best.rowCount) {
          best = {
            id: t.id || null, rowCount: t.rows.length, headers,
            rows: [...t.rows].slice(1, 501).map((r) => [...r.cells].map((c) => c.innerText.replace(/\s+/g, ' ').trim())),
          };
        }
      }
      const bodyHead = (document.body?.innerText || '').replace(/\s+/g, ' ');
      const m = bodyHead.match(/총\s*([\d,]+)\s*건/);
      return { best, totalText: m ? m[1] : null };
    });
    if (!grid.best) return { count: 0, headers: [], rows: [] };
    const rows = grid.best.rows.filter((r) => r.some(Boolean));
    onLog(`조회 결과 ${grid.totalText || rows.length}건 (테이블 ${grid.best.id || '무명'})`);
    return { count: grid.totalText ? Number(grid.totalText.replaceAll(',', '')) : rows.length, headers: grid.best.headers, rows };
  } catch (error) {
    error.screenshot = await saveFailureShot(page, 'gyeoluiseo-query');
    throw error;
  } finally {
    await page?.close().catch(() => {});
  }
}

// ── CLI 래퍼 ─────────────────────────────────────────────────
export async function runQuery(opts, { onLog = () => {} } = {}) {
  const t0 = Date.now();
  const { browser, context, dialogs } = await launch({ dialogPolicy: 'dismiss' });
  try {
    const r = await queryGyeoluiseo({ context, dialogs, onLog }, opts);
    emitResult({ ok: true, ...r, ms: Date.now() - t0 });
    await browser.close();
    process.exit(0);
  } catch (error) {
    await failExit({ name: 'gyeoluiseo-query', error, dialogs });
  } finally {
    await browser.close().catch(() => {});
  }
}
