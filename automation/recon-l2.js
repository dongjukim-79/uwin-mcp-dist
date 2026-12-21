// ─────────────────────────────────────────────────────────────
//  L2 구조 정찰 — 공통업무 후보 화면의 심층 인벤토리 (ADR-0005 5종)
//  node automation/recon-l2.js --screen <프로그램ID>[,<ID>...] [--headless]   ← 내 업무 지도(L1)에서 화면을 골라 바로
//  node automation/recon-l2.js [--pids CAC27G,CDB30S,...] [--headless]       ← 아래 TARGETS 예시 화면
//
//  정책 (안전):
//   - 개인정보: 주민번호·생년월일·계좌 칸은 수집하지 않는다(이름·사번·전화는 수집) — lib/redact.js
//   - 값 입력·저장 없음. 허용 클릭은 두 종류뿐:
//     · follow: 랜딩 페이지의 바로가기 링크 (탐색용)
//     · popupClick: [추가] 등 빈 폼 팝업 열기 — 덤프 후 저장 없이 닫음 (서버 기록 미발생)
//   - iframe 내부까지 재귀 덤프 · dialog dismiss · 순차 1화면 (속도는 ADR-0004 스로틀)
//
//  산출물: <데이터 폴더>/recon-map/l2/<id>.json + <id>.png (+ <id>-popup.png)
// ─────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PATHS } from './lib/paths.js';
import { launch, ensureLogin, switchIdentity } from './lib/uwin.js';
import { redactIdNumbers, scrubFields } from './lib/redact.js';
import { findProgram, hasMenuMap, menuPathText } from './lib/menumap.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(PATHS.recon, 'l2'); // 설치 폴더 밖 데이터 폴더 (lib/paths.js)
const BASE = 'https://uwin.ulsan.ac.kr';
const log = (m) => console.error(`[l2] ${m}`);

// 공통업무 5종의 후보 화면 (URL은 L1 scan-raw.json에서 확정)
//  dept: 진입 전 신분 전환 필요 (없으면 셸로 튕김 — 1차 L2에서 확인)
//  follow: 랜딩 페이지에서 실제 화면으로 가는 링크 텍스트
//  popupClick: 빈 신청 폼 팝업을 여는 버튼 (덤프 후 저장 없이 닫음)
const TARGETS = {
  CDB30S: { name: '결의서내역', dept: true, url: '/GEFF/ACNT/B/CDB30S.aspx?&UWIN_CD=H&SYSTEM_CD=C&seq=1&pid=DBCDB30S&IS_ADMIN=1' },
  CAC27G: { name: '출장신청및정산(원스탑 랜딩)', follow: '신청/정산하기', url: '/GEFF/PSNL/C/CAC27G.aspx?&UWIN_CD=A&SYSTEM_CD=C&seq=1&pid=AACAC27G&IS_ADMIN=1' },
  CAC27S: { name: '출장신청및정산(일반행정)', popupClick: '#CP1_tbarBtn_New', url: '/GEFF/PSNL/C/CAC27S.aspx?&UWIN_CD=H&SYSTEM_CD=C&seq=3&pid=AJCAC27S&IS_ADMIN=1' },
  CCD005: { name: '예산전용신청(G)', dept: true, popupClick: '#CP1_btnAdd2', url: '/GUWIN/GEFF/GBUDG/D/CCD005.aspx?&UWIN_CD=H&SYSTEM_CD=C&seq=1&pid=CDCCD005&IS_ADMIN=1' },
  // 예산신청(G) — 일반행정 > 예산관리 > 예산요구관리. URL·pid는 CCD005·CCF004 패턴에서 추정(L1 지도 없음, 2026-11-26)
  CCB010: { name: '예산신청(G)', dept: true, legacyCookie: true, optIn: true, url: '/GUWIN/GEFF/GBUDG/B/CCB010.aspx?&UWIN_CD=H&SYSTEM_CD=C&seq=1&pid=CBCCB010&IS_ADMIN=1' },
  CIH05S: { name: '출입권한신청(랜딩)', follow: '신규신청 바로가기', url: '/GEFF/GENA/H/CIH05S.aspx?&UWIN_CD=A&SYSTEM_CD=C&seq=1&pid=FBCIH05S&IS_ADMIN=1' },
  // 예산신청(G) — 본예산·추경 신청. 1차는 화면 구조만(팝업 버튼은 L2 결과를 보고 정함). --pids CCB010 --dept <부서>로만 실행
  // 지식재산권신고 —[발명신고]로 빈 신고 폼을 연다(저장 없이 덤프만). 기본 대상 5종에는 넣지 않고 --pids EDE26A로만 실행
  EDE26A: { name: '지식재산권신고(원스탑)', optIn: true, via: '/GEFF/PSNL/C/CAC27G.aspx?&UWIN_CD=A&SYSTEM_CD=C&seq=1&pid=AACAC27G&IS_ADMIN=1', marker: '#CP1_ExToolBar1_New', preClick: '#CP1_ExToolBar1_New', popupClick: '#CP1_ExToolBar1_New', url: '/GEFF/CORP/E/EDE26A.aspx?&gubun=H&UWIN_CD=A&SYSTEM_CD=K&seq=1&pid=ZZEDE26A&IS_ADMIN=1' },
};

// --screen: 내 업무 지도(L1 메뉴 목록)에서 프로그램 ID로 주소·소속을 찾아 대상에 넣는다 (TARGETS를 고칠 필요 없음)
const screenIdx = process.argv.indexOf('--screen');
const screens = screenIdx >= 0 ? String(process.argv[screenIdx + 1] || '').split(',').map((x) => x.trim()).filter(Boolean) : [];
if (screenIdx >= 0) {
  if (!screens.length) { console.error('사용법: node automation/recon-l2.js --screen <프로그램ID>[,<ID>...]'); process.exit(1); }
  if (!hasMenuMap()) { console.error('내 업무 지도(L1)가 아직 없습니다 — 먼저 "node automation/recon-scan.js --profile-only"(몇 분) 또는 AI 앱에서 "내 업무 지도 만들어줘"를 하세요.'); process.exit(1); }
  for (const id of screens) {
    const hit = findProgram(id);
    if (!hit) { console.error(`${id}: 내 메뉴 목록에 없는 화면입니다 — 프로그램 ID를 확인하거나(내 업무 지도 보고서·my_menu_find) 이 계정에 권한이 있는지 확인하세요.`); process.exit(1); }
    TARGETS[id] = { name: `${hit.name} (${menuPathText(hit.path)})`, url: hit.url, sosogCd: hit.sosogCd, legacyCookie: /\/GUWIN\//i.test(hit.url) };
  }
}
const argIdx = process.argv.indexOf('--pids');
const pids = screens.length ? screens
  : argIdx >= 0 ? process.argv[argIdx + 1].split(',') : Object.keys(TARGETS).filter((k) => !TARGETS[k].optIn);

// 한 프레임의 심층 인벤토리 (L1 inventory의 확장판: 옵션 전체·onclick 전체·hidden 카운트)
async function deepInventory(frame) {
  return frame.evaluate(() => {
    const label = (e) => {
      const tr = e.closest('tr');
      return tr ? [...tr.querySelectorAll('th')].map((t) => t.innerText.replace(/\s+/g, ' ').trim()).join('/').slice(0, 60) : '';
    };
    const all = [...document.querySelectorAll('input, select, textarea')];
    const fields = all
      .filter((e) => e.id && !e.id.startsWith('__') && e.type !== 'hidden')
      .map((e) => ({
        id: e.id, tag: e.tagName, type: e.type || '',
        ro: e.readOnly || undefined, dis: e.disabled || undefined,
        label: label(e) || undefined,
        value: (e.value || '').slice(0, 40) || undefined,
        options: e.tagName === 'SELECT'
          ? [...e.options].map((o) => ({ v: o.value.slice(0, 30), t: o.text.trim().slice(0, 30) })).slice(0, 60)
          : undefined,
      }));
    const hiddenCount = all.filter((e) => e.type === 'hidden').length;
    const buttons = [...document.querySelectorAll('input[type=submit], input[type=button], button, a[onclick]')]
      .filter((b) => b.id || (b.value || b.innerText || '').trim())
      .map((b) => ({
        id: b.id || undefined, tag: b.tagName,
        text: (b.value || b.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 24) || undefined,
        onclick: (b.getAttribute('onclick') || '').slice(0, 200) || undefined,
        vis: !!(b.offsetWidth || b.offsetHeight) || undefined,
      }));
    const tables = [...document.querySelectorAll('table')]
      .filter((t) => t.id && t.rows.length >= 1)
      .map((t) => ({
        id: t.id, rows: t.rows.length,
        headers: [...(t.rows[0]?.cells || [])].map((c) => c.innerText.replace(/\s+/g, ' ').trim().slice(0, 20)).filter(Boolean).slice(0, 20),
      }));
    const iframes = [...document.querySelectorAll('iframe')].map((f) => ({ id: f.id || undefined, src: (f.getAttribute('src') || '').slice(0, 120) }));
    const tabs = [...document.querySelectorAll('[class*=tab] a, [class*=Tab] a, ul.tab li')]
      .map((t) => t.innerText.replace(/\s+/g, ' ').trim().slice(0, 20)).filter(Boolean).slice(0, 20);
    const bodyHead = (document.body?.innerText || '').replace(/\s+/g, ' ').slice(0, 300);
    return { title: document.title.slice(0, 90), fields, hiddenCount, buttons, tables, iframes, tabs, bodyHead };
  });
}

async function dumpPage(p) {
  const frames = [];
  for (const f of p.frames()) {
    try {
      const inv = await deepInventory(f);
      // 수집 최소화: 주민번호·생년월일·계좌 칸은 값을 버리고, 글 속 식별번호는 가린다(이름·사번·전화는 수집) (2026-09-22)
      frames.push({
        frameUrl: f === p.mainFrame() ? '(main)' : f.url().slice(0, 140), ...inv,
        fields: scrubFields(inv.fields),
        buttons: (inv.buttons || []).map((b) => ({ ...b, text: b.text && redactIdNumbers(b.text) })),
        bodyHead: redactIdNumbers(inv.bodyHead),
      });
    } catch (e) {
      frames.push({ frameUrl: f.url().slice(0, 140), error: e.message.split('\n')[0].slice(0, 100) });
    }
  }
  return frames;
}

const { browser, context } = await launch({ dialogPolicy: 'dismiss' });
try {
  fs.mkdirSync(OUT_DIR, { recursive: true, mode: 0o700 });
  const page = await context.newPage();
  await ensureLogin(page, { onLog: log });
  const deptArg = process.argv.includes('--dept') ? process.argv[process.argv.indexOf('--dept') + 1] : null;
  if (deptArg && Object.values(TARGETS).some((t) => t.dept)) {
    await switchIdentity(page, deptArg, { onLog: log, optional: true });
  }

  const summary = [];
  for (const pid of pids) {
    const t = TARGETS[pid];
    if (!t) { log(`알 수 없는 pid ${pid} — 건너뜀`); continue; }
    log(`${pid} ${t.name} 진입`);
    if (t.sosogCd && !deptArg) await switchIdentity(page, t.sosogCd, { onLog: log, optional: true }); // 그 메뉴가 보이는 소속으로
    if (t.legacyCookie) { // GUWIN 화면은 레거시 SSO 핸드셰이크(.UWINAuthCookie) 뒤에 열어야 튕기지 않는다
      for (let w = 0; w < 30000; w += 500) {
        if ((await context.cookies(BASE)).some((c) => c.name === '.UWINAuthCookie')) break;
        await page.waitForTimeout(500);
      }
    }
    await page.goto(BASE + t.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(3000); // 동적 로딩 안정화
    if (page.url().includes('s.ulsan.ac.kr')) {
      log('세션 만료 — 재로그인');
      await ensureLogin(page, { onLog: log });
      await page.goto(BASE + t.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(3000);
    }

    // A계열(원스탑) 진입 튕김 복구: 같은 계열 화면을 경유한 뒤 재시도 (12·14차 정찰 패턴)
    if (t.via && t.marker) {
      for (let i = 0; i < 3 && !(await page.locator(t.marker).count()); i++) {
        log(`  진입 튕김(${page.url().slice(0, 50)}) — 경유 후 재시도 ${i + 1}`);
        await page.goto(BASE + t.via, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
        await page.waitForTimeout(2500);
        await page.goto(BASE + t.url, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
        await page.waitForTimeout(3000);
      }
    }

    // 랜딩 페이지면 바로가기 링크를 따라간다 (새 탭 가능)
    let target = page;
    if (t.follow) {
      const link = page.locator(`a:has-text("${t.follow}")`).first();
      if (await link.count()) {
        log(`  바로가기 "${t.follow}" 따라감`);
        await link.click();
        await page.waitForTimeout(3000);
        const pages = context.pages();
        target = pages[pages.length - 1];
        await target.waitForLoadState('domcontentloaded').catch(() => {});
        await target.waitForTimeout(1000).catch(() => {});
      } else {
        log(`  바로가기 "${t.follow}" 링크 없음 — 현재 화면 덤프`);
      }
    }

    const rec = { pid, name: t.name, url: t.url, scannedAt: new Date().toISOString() };
    rec.landedUrl = target.url().slice(0, 160);
    rec.frames = await dumpPage(target);
    await target.screenshot({ path: path.join(OUT_DIR, `${pid}.png`), fullPage: true }).catch(() => {});

    // 빈 신청 폼 팝업 열어 구조만 덤프 (저장 없이 닫음 — 서버 기록 미발생)
    if (t.popupClick) {
      // EDE26A: 첫 클릭은 본인 신고 목록 조회(버튼이 [추가]로 바뀜), 두 번째 클릭이 빈 신고 폼
      if (t.preClick) {
        log(`  사전 클릭 ${t.preClick}`);
        await target.click(t.preClick).catch((e) => log(`  사전 클릭 실패: ${e.message.split('\n')[0]}`));
        await target.waitForTimeout(4000);
      }
      const before = context.pages().length;
      log(`  팝업 열기 ${t.popupClick}`);
      await target.click(t.popupClick).catch((e) => log(`  팝업 클릭 실패: ${e.message.split('\n')[0]}`));
      await target.waitForTimeout(t.preClick ? 6000 : 4000);
      const pages = context.pages();
      if (pages.length > before) {
        const popup = pages[pages.length - 1];
        await popup.waitForLoadState('domcontentloaded').catch(() => {});
        rec.popup = { url: popup.url().slice(0, 160), frames: await dumpPage(popup) };
        await popup.screenshot({ path: path.join(OUT_DIR, `${pid}-popup.png`), fullPage: true }).catch(() => {});
        await popup.close().catch(() => {});
      } else {
        rec.popup = { url: '(같은 페이지 모달)', frames: await dumpPage(target) };
        await target.screenshot({ path: path.join(OUT_DIR, `${pid}-popup.png`), fullPage: true }).catch(() => {});
      }
    }

    if (target !== page) await target.close().catch(() => {});
    fs.writeFileSync(path.join(OUT_DIR, `${pid}.json`), JSON.stringify(rec, null, 1));
    const count = (frames, key) => frames.reduce((n, f) => n + (f[key]?.length || 0), 0);
    summary.push({
      pid, name: t.name, landedUrl: rec.landedUrl,
      fields: count(rec.frames, 'fields'), buttons: count(rec.frames, 'buttons'), tables: count(rec.frames, 'tables'),
      popupFields: rec.popup ? count(rec.popup.frames, 'fields') : undefined,
      popupUrl: rec.popup?.url,
    });
    log(`${pid} 완료 — 필드 ${summary.at(-1).fields}${rec.popup ? `, 팝업 필드 ${summary.at(-1).popupFields}` : ''}`);
  }
  console.log(JSON.stringify({ ok: true, out: OUT_DIR, summary }, null, 2));
} finally {
  await browser.close().catch(() => {});
}
