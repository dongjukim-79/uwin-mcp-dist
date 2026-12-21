// ─────────────────────────────────────────────────────────────
//  L1 내 업무 지도 (첫 실행) — 소속·예산부서 프로필 + 신분별 메뉴 + 권한 내 전체 화면 인벤토리
//  node automation/recon-scan.js [--headless] [--limit N] [--delay ms] [--profile-only] [--restart]
//
//  단계: ① 소속(겸직) 목록 ② 신분별 메뉴 목록 ③ 신분별 예산부서 (lib/profile.js — 몇 분)
//        ④ 화면 인벤토리 (처음 신분의 메뉴 전체 + 다른 신분에만 있는 메뉴, 약 40분+ — 끊기면 이어서)
//        ⑤ 보고서 scan-report.md
//  --profile-only: ①~③만 (메뉴가 바뀌었을 때의 빠른 새로고침)
//
//  정책 (안전):
//   - 열람만: goto + DOM 덤프. 버튼 클릭·폼 제출·값 입력 일절 없음
//   - dialog는 dismiss (모르는 화면의 confirm 실수 방지)
//   - 순차 1페이지 + 기본 2초 딜레이 (직원 1명 브라우징 수준 부하)
//   - 5xx/연속 오류 백오프, 5연속 오류 시 중단
//   - 세션 만료(SSO 리다이렉트) 감지 시 재로그인 후 재시도
//   - 이름에 결재·상신·승인·접수·배부·발송이 들어간 메뉴는 열지 않고 목록에만 남긴다(skipped-policy)
//   - 진행 상황을 scan-progress.json에 남겨, 다시 실행하면 끝난 화면은 건너뛴다(--restart로 처음부터)
//
//  산출물: <데이터 폴더>/recon-map/scan-raw.json (기계용) + scan-report.md (사람용)
// ─────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PATHS } from './lib/paths.js';
import { launch, ensureLogin, switchIdentity } from './lib/uwin.js';
import { loadMenu, loadProfile } from './lib/menumap.js';
import { buildProfile, profileSummary } from './lib/profile.js';
import { redactIdNumbers, scrubFields } from './lib/redact.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = PATHS.recon; // 설치 폴더 밖 데이터 폴더 (lib/paths.js)
const BASE = 'https://uwin.ulsan.ac.kr';

const arg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : dflt;
};
const DELAY = Number(arg('--delay', 2000));
const LIMIT = Number(arg('--limit', 0)); // 0 = 전체
const log = (m) => console.error(`[scan] ${m}`);

// 열면 안 되는 메뉴 — 목록에만 남긴다 (열람만으로 상태가 바뀌는 결재·접수 계열 방지)
export const POLICY_SKIP = /결재|상신|승인|접수|배부|발송/;
const PROGRESS = path.join(OUT_DIR, 'scan-progress.json');
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

// ── 2. 화면 인벤토리 덤프 (열람만) ───────────────────────────
async function inventory(page) {
  return page.evaluate(() => {
    const label = (e) => {
      const tr = e.closest('tr');
      return tr ? [...tr.querySelectorAll('th')].map((t) => t.innerText.replace(/\s+/g, ' ').trim()).join('/').slice(0, 40) : '';
    };
    const fields = [...document.querySelectorAll('input, select, textarea')]
      .filter((e) => e.id && !e.id.startsWith('__') && e.type !== 'hidden')
      .map((e) => ({
        id: e.id, tag: e.tagName, type: e.type || '',
        ro: e.readOnly || undefined, dis: e.disabled || undefined,
        label: label(e) || undefined,
        options: e.tagName === 'SELECT' ? [...e.options].slice(0, 12).map((o) => o.text.trim()).filter(Boolean) : undefined,
      }));
    const buttons = [...document.querySelectorAll('input[type=submit], input[type=button], button')]
      .filter((b) => b.id || (b.value || b.innerText || '').trim())
      .map((b) => ({
        id: b.id || undefined, text: (b.value || b.innerText || '').trim().slice(0, 20) || undefined,
        onclick: (b.getAttribute('onclick') || '').slice(0, 80) || undefined,
        vis: !!(b.offsetWidth || b.offsetHeight) || undefined,
      }));
    const tables = [...document.querySelectorAll('table')]
      .filter((t) => t.id && t.rows.length >= 1)
      .map((t) => ({
        id: t.id, rows: t.rows.length,
        headers: [...(t.rows[0]?.cells || [])].map((c) => c.innerText.replace(/\s+/g, ' ').trim().slice(0, 16)).filter(Boolean).slice(0, 14),
      }));
    return { title: document.title.slice(0, 90), fields, buttons, tables };
  });
}

function classify(title, bodyHead) {
  if (/개체 참조|서버 오류|오류가 있습니다/.test(title + bodyHead)) return 'server-error';
  if (/권한이 없|접근.*없|사용할 수 없/.test(bodyHead)) return 'no-access';
  return 'ok';
}

// ── 3. 메인 ──────────────────────────────────────────────────
const t0 = Date.now();
const PROFILE_ONLY = process.argv.includes('--profile-only');
const RESTART = process.argv.includes('--restart');
const { browser, context, dialogs } = await launch({ dialogPolicy: 'dismiss' });
try {
  fs.mkdirSync(OUT_DIR, { recursive: true, mode: 0o700 });
  const env = { context, dialogs, onLog: log };
  log('①~③ 소속·신분별 메뉴·예산부서');
  const prof = await buildProfile(env, { budget: true });
  for (const r of prof.results) log(`  ${r.sosogCd} ${r.name}: 메뉴 ${r.menus ?? '?'}개, 예산부서 ${r.budgetDepts ? r.budgetDepts.length + '개' : (r.budgetNote || '-')}${r.error ? ' / 오류 ' + r.error : ''}`);
  if (PROFILE_ONLY) {
    console.log(JSON.stringify({ ok: true, profileOnly: true, identities: prof.results.length, minutes: Math.round((Date.now() - t0) / 60000) }));
    process.exitCode = 0;
  } else {
  // ④ 스캔 대상: 처음 신분의 메뉴 전체 + 다른 신분에만 있는 메뉴(그 신분으로 전환해 연다)
  const start = prof.identities.find((x) => x.current) || prof.identities[0];
  const groups = [];
  const seen = new Set();
  for (const r of [...prof.results].sort((a, b) => (b.sosogCd === start.sosogCd) - (a.sosogCd === start.sosogCd))) {
    const list = (loadMenu(r.sosogCd) || []).filter((p) => { const k = `${p.id}|${p.url}`; if (seen.has(k)) return false; seen.add(k); return true; });
    if (list.length) groups.push({ sosogCd: r.sosogCd, name: r.name, programs: list });
  }
  let programs = groups.flatMap((g) => g.programs.map((p) => ({ ...p, sosogCd: g.sosogCd })));
  if (LIMIT) programs = programs.slice(0, LIMIT);

  // 이어서 하기: 지난 진행 기록(같은 대상)이 있으면 끝난 화면을 건너뛴다
  const prev = RESTART ? null : readJson(PROGRESS);
  const done = new Map((prev?.results || []).map((r) => [`${r.sosogCd}|${r.id}|${r.url}`, r]));
  const results = [];
  const pending = [];
  for (const p of programs) { const d = done.get(`${p.sosogCd}|${p.id}|${p.url}`); if (d) results.push(d); else pending.push(p); }
  log(`④ 화면 ${programs.length}개 (이어서: 끝난 ${results.length}개 건너뜀, 남은 ${pending.length}개) — 딜레이 ${DELAY}ms`);
  const saveProgress = () => fs.writeFileSync(PROGRESS, JSON.stringify({ startedAt: prev?.startedAt || new Date(t0).toISOString(), results }), { mode: 0o600 });
  // 중간에 멈춰도(창 닫기·앱 종료·Ctrl+C) 다음 실행이 이어서 하도록 진행 기록을 남기고 끝낸다
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(sig, () => { try { saveProgress(); log(`중단 신호(${sig}) — 진행 기록 저장(${results.length}/${programs.length}), 다시 실행하면 이어서 합니다`); } catch { /* 무시 */ } process.exit(130); });
  }

  const page = await context.newPage();
  await ensureLogin(page, { onLog: log });
  let curSosog = start.sosogCd;
  let consecutiveErrors = 0;
  for (let i = 0; i < pending.length; i++) {
    const p = pending[i];
    const rec = { ...p, scan: null, status: null };
    if (POLICY_SKIP.test(p.name)) {
      rec.status = 'skipped-policy';
      results.push(rec);
      continue;
    }
    try {
      if (p.sosogCd !== curSosog) {
        log(`신분 전환 → ${p.sosogCd} (그 신분에만 있는 메뉴)`);
        await page.goto('https://uwin.ulsan.ac.kr/nuwin/', { waitUntil: 'domcontentloaded' });
        await switchIdentity(page, p.sosogCd, { onLog: log });
        curSosog = p.sosogCd;
      }
      const res = await page.goto(BASE + p.url, { waitUntil: 'domcontentloaded', timeout: 25000 });
      await page.waitForTimeout(800);
      // 세션 만료 감지 → 재로그인 후 1회 재시도
      if (page.url().includes('s.ulsan.ac.kr')) {
        log('세션 만료 — 재로그인');
        await ensureLogin(page, { onLog: log });
        if (curSosog !== start.sosogCd) await switchIdentity(page, curSosog, { onLog: log });
        await page.goto(BASE + p.url, { waitUntil: 'domcontentloaded', timeout: 25000 });
        await page.waitForTimeout(800);
      }
      const httpStatus = res ? res.status() : 0;
      const bodyHead = await page.evaluate(() => (document.body?.innerText || '').replace(/\s+/g, ' ').slice(0, 200));
      const invRaw = await inventory(page);
      // 수집 최소화: 식별번호 칸은 버리고 글 속 식별번호는 가린다(이름·사번·전화는 수집) (2026-09-22)
      const inv = { ...invRaw, fields: scrubFields(invRaw.fields), buttons: invRaw.buttons.map((b) => ({ ...b, text: b.text && redactIdNumbers(b.text) })) };
      rec.status = httpStatus >= 500 ? 'server-error' : classify(inv.title, bodyHead);
      rec.scan = rec.status === 'ok' ? inv : { title: inv.title, bodyHead: redactIdNumbers(bodyHead).slice(0, 120) };
      consecutiveErrors = rec.status === 'ok' ? 0 : consecutiveErrors + (httpStatus >= 500 ? 1 : 0);
    } catch (e) {
      rec.status = 'load-error';
      rec.scan = { error: e.message.split('\n')[0].slice(0, 120) };
      consecutiveErrors += 1;
      await page.waitForTimeout(5000); // 오류 백오프
    }
    results.push(rec);
    if ((i + 1) % 5 === 0 || i === pending.length - 1) {
      saveProgress();
      log(`${results.length}/${programs.length} (${rec.status}) — ${p.name}`);
    }
    if (consecutiveErrors >= 5) {
      saveProgress();
      log('연속 오류 5회 — 서버 보호를 위해 스캔 중단 (다시 실행하면 이어서 합니다)');
      break;
    }
    await page.waitForTimeout(DELAY);
  }
  saveProgress();
  if (curSosog !== start.sosogCd) await switchIdentity(page, start.sosogCd, { onLog: log }).catch(() => {});
  fs.writeFileSync(path.join(OUT_DIR, 'scan-raw.json'), JSON.stringify(results, null, 1), { mode: 0o600 });
  const finished = results.length >= programs.length && consecutiveErrors < 5;
  if (finished) fs.rmSync(PROGRESS, { force: true });

  // ── 4. 기계 생성 보고서 ──
  const okCount = results.filter((r) => r.status === 'ok').length;
  const bySystem = {};
  for (const r of results) (bySystem[r.system] ||= []).push(r);
  const md = [];
  md.push('# 내 업무 지도 (L1)');
  md.push('');
  md.push('## 내 소속·예산부서');
  md.push('');
  md.push('```');
  md.push(profileSummary(loadProfile()));
  md.push('```');
  md.push('');
  md.push(`- 스캔 일시: ${new Date().toLocaleString('ko-KR')} · 소요 ${Math.round((Date.now() - t0) / 60000)}분`);
  md.push(`- 계정 권한 기준 프로그램 ${results.length}개 중 정상 열람 ${okCount}개 / 서버오류 ${results.filter((r) => r.status === 'server-error').length} / 접근불가 ${results.filter((r) => r.status === 'no-access').length} / 로드실패 ${results.filter((r) => r.status === 'load-error').length} / 정책상 열지 않음 ${results.filter((r) => r.status === 'skipped-policy').length}${finished ? '' : ' — **미완료: 다시 실행하면 이어서 합니다**'}`);
  md.push('- 정책: 열람만(클릭·입력 없음), 순차 2초 딜레이, dialog dismiss, 결재·상신·승인·접수·배부·발송 메뉴는 열지 않음');
  md.push('');
  for (const [system, rows] of Object.entries(bySystem)) {
    md.push(`## ${system} (${rows.length})`);
    md.push('');
    md.push('| 화면 | 경로 | 상태 | 입력필드 | 버튼 | 테이블 | 주요 버튼 |');
    md.push('|---|---|---|---|---|---|---|');
    for (const r of rows) {
      const s = r.scan || {};
      const btnNames = (s.buttons || []).filter((b) => b.vis && b.text).map((b) => b.text).slice(0, 5).join('·');
      md.push(`| ${r.name} (${r.id})${r.sosogCd && r.sosogCd !== start.sosogCd ? ` [신분 ${r.sosogCd}]` : ''} | ${(r.path || '').replace(/\^/g, ' › ')} | ${r.status} | ${(s.fields || []).length || ''} | ${(s.buttons || []).length || ''} | ${(s.tables || []).length || ''} | ${btnNames} |`);
    }
    md.push('');
  }
  fs.writeFileSync(path.join(OUT_DIR, 'scan-report.md'), md.join('\n'), { mode: 0o600 });
  log(`완료 — 보고서: ${path.join(OUT_DIR, 'scan-report.md')} (${Math.round((Date.now() - t0) / 60000)}분)`);
  console.log(JSON.stringify({ ok: finished, finished, total: programs.length, done: results.length, okCount, minutes: Math.round((Date.now() - t0) / 60000) }));
  if (!finished) process.exitCode = 3;
  }
} finally {
  await browser.close().catch(() => {});
}
