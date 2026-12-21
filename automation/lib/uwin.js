// ─────────────────────────────────────────────────────────────
//  UWIN 자동화 공용 라이브러리 (Playwright)
//  - 브라우저 부트스트랩: 헤드리스 기본, --headed 지원
//  - 세션 재사용: <데이터 폴더>/.state/storageState.json (lib/paths.js — 설치 폴더 밖)
//  - 만료 감지(SSO 리다이렉트) 시: 사용자가 헤디드 창에서 직접 로그인할 때까지 대기 (ADR-0005).
//    배포판에는 자격증명 자동 입력 경로가 없다(환경변수 자격증명 분기 제거).
//    헤드리스 실행 중에도 로그인만은 임시 헤디드 창을 띄워 받는다 (로그인 후 창 자동 닫힘)
//  - 세션 파일 보호: 0600 권한, 만료 감지·최대 보존시간 초과 시 자동 파기, clearSession()으로 즉시 파기
//  - 메모리 전용 모드(UWIN_SESSION_MEMORY_ONLY=1, MCP 서버가 켬): 세션을 파일에 읽고 쓰지 않는다.
//    브라우저가 닫히면 세션도 사라진다 — 모드 전환처럼 브라우저를 다시 띄울 때는 호출자가
//    storageState 객체를 메모리로 넘긴다 (2026-09-13 사용자 결정, 보안 3차 PS-10)
//  - 중앙 속도 제한: 모든 페이지에 lib/throttle.js 관문 설치 (ADR-0004)
//  - 모든 페이지에 dialog 핸들러 기본 등록 (미등록 시 저장에서 멈춤 — 정찰 확인)
//  - 실패 시 <데이터 폴더>/artifacts/ 스크린샷 + JSON 에러 헬퍼
//  - 프로세스 간 UWIN 조작 잠금 (lib/uwinlock.js) — 여러 AI 앱이 동시에 조작하지 못하게
//
//  셀렉터 확정 기록: docs/recon-uwin.md · SSO 폼은 2026-08-24 라이브 확인
// ─────────────────────────────────────────────────────────────
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { installThrottle } from './throttle.js';
import { findProgram } from './menumap.js';
import { redactForOutput } from './redact.js';
import { PATHS, ensureDir } from './paths.js';
import { acquireUwinLock, releaseUwinLock } from './uwinlock.js';

export const HOME = 'https://uwin.ulsan.ac.kr/nuwin/';

/** MCP 서버는 세션을 메모리에만 둔다. 호출 시점에 읽는다(서버가 import 뒤에 환경변수를 설정). */
export function isMemoryOnlySession() {
  return process.env.UWIN_SESSION_MEMORY_ONLY === '1';
}

// 데이터 폴더는 설치 폴더 밖 (lib/paths.js). UWIN_DATA_DIR로 재지정 가능.
const STATE_DIR = PATHS.state;
export const STATE_PATH = path.join(STATE_DIR, 'storageState.json');
const ARTIFACTS_DIR = PATHS.artifacts;

// 세션 프로브 겸 사용자 조회 API — 유효 시 200+user JSON, 만료 시 401 [확정]
const AUTH_USER_API = 'https://uwin.ulsan.ac.kr/nuwin/api/auth/user';

// ── 통합로그인(SSO) 페이지 [확정: 2026-08-24 라이브 확인] ──────
const SSO = {
  host: 's.ulsan.ac.kr',
  id: '#id',
  pw: '#pw',
  submit: 'a.btn-login',
  captcha: '#captcha', // 평소 숨김 — 보이면 자동화 불가(수동 로그인 필요)
};

// ── nuwin 셸 [확정: 2026-08-24 라이브 확인] ───────────────────
const SHELL = {
  sosogSelect: '#ddlSosog',   // 신분(소속) 전환 combobox — 로그인 성공 마커
  headerWrap: '.header-wrap', // 사용자명·세션 타이머 포함
};

// ── 겸직 신분 표시명 (선택) ─────────────────────────────────
// 겸직 목록의 진실은 셸 ddlSosog(동적)이며, 여기는 표시명 보조용.
// 개인별 겸직은 config.json의 identities에 넣는다 (배포판은 비어 있음 — 백지 원칙).
export const IDENTITIES = loadConfig().identities || {};

const noop = () => {};

// 기본은 헤디드(사용자가 보는 것 선호, 2026-08-25 결정). --headless 시에만 헤드리스.
// --headed는 하위호환으로 계속 받되 이미 기본값이라 의미 없음.
export function isHeaded() {
  return !process.argv.includes('--headless');
}

// ── 브라우저 부트스트랩 ──────────────────────────────────────
/**
 * 브라우저 + 세션 컨텍스트 생성.
 * 저장된 storageState가 있으면 물려받고, 컨텍스트의 모든 페이지(팝업 포함)에
 * dialog 핸들러를 자동 등록한다.
 * 헤디드(--headed)일 때는 사람이 따라볼 수 있게 동작을 slowMo로 늦춘다.
 * @returns {{browser, context, dialogs: Array<{type,message}>, hasState: boolean}}
 */
export async function launch({ headed = isHeaded(), slowMo = headed ? 150 : 0, dialogPolicy = 'accept', storageState = null } = {}) {
  acquireUwinLock(); // 다른 프로그램이 UWIN을 조작 중이면 여기서 사람이 읽을 수 있는 오류
  let browser = null;
  let context;
  let hasState = false;
  try {
    browser = await chromium.launch({ headless: !headed, slowMo });
    browser.on('disconnected', () => releaseUwinLock());
    if (isMemoryOnlySession()) {
      clearSession(); // 이전 버전·비정상 종료로 남은 세션 파일은 쓰지 않고 파기
      hasState = !!storageState;
      context = await browser.newContext(storageState ? { storageState } : {});
    } else {
      purgeStaleSession();
      hasState = fs.existsSync(STATE_PATH);
      try {
        context = await browser.newContext(hasState ? { storageState: STATE_PATH } : {});
      } catch {
        clearSession(); // 손상된 세션 파일 — 파기하고 무상태로 다시 (보안 3차 K12)
        hasState = false;
        context = await browser.newContext();
      }
    }
  } catch (e) {
    if (browser) await browser.close().catch(() => {}); // disconnected 이벤트가 잠금을 푼다
    else releaseUwinLock();
    throw e;
  }
  // 탐색 타임아웃 90초 — nuwin 첫 화면이 3.8MB 벤더 번들을 동기 로드해 느린 회선에서
  // Playwright 기본 30초를 넘김 (2026-09-04 실측). 요소 대기 타임아웃은 각 호출부 값 유지.
  context.setDefaultNavigationTimeout(90000);
  context.__uwinHeaded = headed; // 실제 표시 모드 (argv와 별개 — MCP 런타임 전환 대응)
  const dialogs = [];
  context.on('page', (p) => {
    installThrottle(p); // 중앙 속도 제한 (ADR-0004) — 모든 페이지·팝업에 적용
    attachDialogHandler(p, dialogs, dialogPolicy);
  });
  return { browser, context, dialogs, hasState };
}

/** confirm()/alert() 처리 + 메시지 수집. 업무 흐름은 accept(저장·삭제 필수),
 *  정찰 스캔은 dismiss(모르는 화면에서 실수 방지). */
export function attachDialogHandler(page, dialogs = [], policy = 'accept') {
  if (page.__uwinDialogAttached) return dialogs;
  page.__uwinDialogAttached = true;
  page.on('dialog', async (d) => {
    dialogs.push({ type: d.type(), message: d.message() });
    if (policy === 'dismiss' && d.type() !== 'alert') await d.dismiss().catch(noop);
    else await d.accept().catch(noop);
  });
  return dialogs;
}

// ── 세션 ─────────────────────────────────────────────────────
/**
 * 페이지를 띄우지 않는 세션 생존 확인 겸 사용자 조회.
 * @returns {Promise<{userId,name,sabeon,sosogCd,sosogNm}|null>} 만료면 null
 */
export async function fetchUserHttp(context) {
  try {
    const res = await context.request.get(AUTH_USER_API, { timeout: 8000 });
    if (!res.ok()) return null;
    const body = await res.json();
    const u = body?.result;
    if (!u?.userId) return null;
    return {
      userId: u.userId,
      name: u.userNm,
      sabeon: u.sabeon,
      sosogCd: u.sosogCd,
      sosogNm: u.sosogNm,
    };
  } catch {
    return null;
  }
}

// 세션 파일 최대 보존시간 — 이 시간이 지나면 유효 여부와 무관하게 파기 (기본 8시간 = 근무일 1일)
const SESSION_MAX_AGE_MS = Number(process.env.UWIN_SESSION_MAX_AGE_H || 8) * 3600_000;

/** 세션(쿠키) 저장 — 소유자만 읽을 수 있게 0600. Playwright의 storageState({path})는 권한을 못 정하므로 직접 쓴다. */
export async function saveSession(context) {
  if (isMemoryOnlySession()) return; // 메모리 전용 — 디스크에 인증정보를 남기지 않는다
  ensureDir(STATE_DIR);
  const state = await context.storageState();
  fs.writeFileSync(STATE_PATH, JSON.stringify(state), { mode: 0o600 });
  try { fs.chmodSync(STATE_PATH, 0o600); } catch {}
}

/** 세션 파일 즉시 파기 (로그아웃·MCP 종료). @returns {boolean} 파기했는지 */
export function clearSession() {
  try { fs.unlinkSync(STATE_PATH); return true; } catch { return false; }
}

/** 최대 보존시간을 넘긴 세션 파일 파기 (launch 시 호출). */
export function purgeStaleSession() {
  try {
    const age = Date.now() - fs.statSync(STATE_PATH).mtimeMs;
    if (age > SESSION_MAX_AGE_MS) { fs.unlinkSync(STATE_PATH); return true; }
  } catch {}
  return false;
}

// ── 로그인 ───────────────────────────────────────────────────
/**
 * HOME 진입 직후 상태 판별. uwin → SSO 리다이렉트가 JS로 늦게 일어나므로
 * URL만 보지 말고 셸 마커/SSO 폼이 실제로 나타날 때까지 폴링한다.
 * @returns {'shell'|'sso'}
 */
async function waitLoginState(page, timeout = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await page.locator(SHELL.sosogSelect).count()) return 'shell';
    if (page.url().includes(SSO.host) && await page.locator(SSO.id).count()) return 'sso';
    await page.waitForTimeout(250);
  }
  throw new Error('로그인 상태 판별 실패 — nuwin 셸도 SSO 폼도 나타나지 않음');
}

const LOGIN_WAIT_MS = Number(process.env.UWIN_LOGIN_WAIT_MS || 180000);

/** SSO 폼이 떠 있는 page에서 사용자가 직접 로그인할 때까지 대기 */
async function waitManualLogin(page, reason, onLog) {
  onLog(`${reason} — 열린 브라우저 창에서 직접 로그인하세요 (${Math.round(LOGIN_WAIT_MS / 60000)}분 대기, 비밀번호는 저장되지 않음)`);
  try {
    await page.waitForURL((u) => !u.href.includes(SSO.host), { timeout: LOGIN_WAIT_MS });
  } catch {
    throw new Error(`직접 로그인 대기 시간 초과(${Math.round(LOGIN_WAIT_MS / 60000)}분) — 다시 실행 후 로그인해 주세요.`);
  }
}

/**
 * 헤드리스 실행 중 직접 로그인이 필요할 때: 임시 헤디드 브라우저를 띄워
 * 사용자가 로그인하게 하고, 세션(storageState)만 저장한 뒤 창을 닫는다.
 * 호출한 헤드리스 컨텍스트는 이 세션 쿠키를 넘겨받아 이어서 작업한다.
 */
/** @returns {Promise<object>} 로그인된 storageState (쿠키) — 호출자가 헤드리스 컨텍스트로 옮긴다 */
async function headedLoginWindow(reason, onLog) {
  onLog(`${reason} — 로그인 창을 띄웁니다 (헤드리스 중에도 로그인은 창에서 직접)`);
  const browser = await chromium.launch({ headless: false });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(HOME, { waitUntil: 'domcontentloaded' });
    let state = await waitLoginState(page);
    if (state === 'sso') {
      await waitManualLogin(page, '로그인 창 열림', onLog);
      await page.waitForLoadState('domcontentloaded');
      if (!page.url().startsWith('https://uwin.ulsan.ac.kr')) {
        await page.goto(HOME, { waitUntil: 'domcontentloaded' });
      }
      state = await waitLoginState(page);
      if (state !== 'shell') throw new Error('로그인 후 nuwin 셸 진입 실패');
    }
    const loggedIn = await context.storageState();
    await saveSession(context); // 메모리 전용이면 아무것도 쓰지 않음
    onLog('로그인 완료 — 창을 닫고 헤드리스 작업을 계속합니다');
    return loggedIn;
  } finally {
    await browser.close().catch(() => {});
  }
}

async function doSsoLogin(page, { onLog = noop } = {}) {
  // 배포판: 자격증명 자동 입력 없음 — 로그인은 사용자가 SSO 창에 직접 타이핑한다 (ADR-0005, 2026-09-13 개정).
  const captchaVisible = await page.locator(SSO.captcha).isVisible().catch(() => false);
  const reason = captchaVisible ? '자동입력 방지문자 표시' : '세션 없음';
  const contextHeaded = page.context().__uwinHeaded ?? isHeaded();
  if (!contextHeaded) {
    // 헤드리스여도 로그인만은 임시 창으로 — 로그인 후 세션 쿠키를 이어받는다
    const loggedIn = await headedLoginWindow(reason, onLog);
    await page.context().addCookies(loggedIn.cookies || []);
    await page.goto(HOME, { waitUntil: 'domcontentloaded' });
    return;
  }
  await waitManualLogin(page, reason, onLog);
  await page.waitForLoadState('domcontentloaded');
}

/**
 * HOME 진입 → 세션 만료(SSO 리다이렉트)면 재로그인 → 세션 저장.
 * SSO는 로그인 후 그룹웨어(ezPortal)로 착지시키므로 nuwin 셸로 재진입한다.
 * @returns {Promise<{userId,name,sabeon,sosogCd,sosogNm}>}
 */
export async function ensureLogin(page, { onLog = noop } = {}) {
  await page.goto(HOME, { waitUntil: 'domcontentloaded' });
  let state = await waitLoginState(page);
  if (state === 'sso') {
    onLog('세션 없음/만료 — SSO 재로그인');
    clearSession(); // 만료된 세션 파일은 즉시 파기 (재로그인 성공 시 새로 저장)
    await doSsoLogin(page, { onLog });
    if (!page.url().startsWith('https://uwin.ulsan.ac.kr')) {
      await page.goto(HOME, { waitUntil: 'domcontentloaded' });
    }
    state = await waitLoginState(page);
    if (state !== 'shell') throw new Error('재로그인 후에도 nuwin 셸 진입 실패');
  } else {
    onLog('기존 세션 유효');
  }
  await saveSession(page.context());
  const user = await fetchUserHttp(page.context());
  if (!user) throw new Error('셸 진입 후에도 사용자 API(/nuwin/api/auth/user) 인증 실패');
  return user;
}

// ── 그룹웨어(gw.ulsan.ac.kr) [확정: 2026-11-20 L3] ─────────────
// UWIN 세션 파일만으로는 그룹웨어에 들어가지 못한다(SSO agentId=26 로그인 폼으로 보냄) — 같은 SSO로 한 번 더 통과시킨다.
export const GW_BASE = 'https://gw.ulsan.ac.kr';
const GW_PORTAL = GW_BASE + '/ezPortal/Main/IndexPortal';

/** 그룹웨어 포털 진입 보장. SSO 폼이 나오면 UWIN과 같은 방식으로 로그인한다. */
export async function ensureGroupware(page, { onLog = noop } = {}) {
  for (let i = 0; i < 2; i++) {
    await page.goto(GW_PORTAL, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    const start = Date.now();
    let state = null;
    while (!state && Date.now() - start < 20000) {
      // 포털 URL은 SSO로 튕기기 전에 잠깐 보인다 — 포털 배치 프레임이 붙어야 진입으로 본다
      if (page.url().startsWith(GW_BASE) && page.frames().some((f) => f.url().includes('/ezPortal/Main/PortalLayout'))) state = 'gw';
      else if (page.url().includes(SSO.host) && await page.locator(SSO.id).count()) state = 'sso';
      else await page.waitForTimeout(250);
    }
    if (state === 'gw') return true;
    if (state !== 'sso') break;
    onLog('그룹웨어 SSO 로그인');
    await doSsoLogin(page, { onLog });
  }
  throw new Error(`그룹웨어 진입 실패(${page.url().slice(0, 70)})`);
}

/** 옛 화면(ASP.NET) 진입 — 튕기면(세션 끊김) 로그인을 확보하고 다시 연다. readySelector가 보이면 true
 *  (uwin-ai 혈통은 별도 크롬을 띄워 복구했으나, 정본은 같은 창에서 ensureLogin — UWIN-AI(d) 앱·확장과 같은 방식) */
export async function gotoLegacy(page, url, readySelector, { onLog = noop, tries = 3 } = {}) {
  for (let i = 0; i < tries; i++) {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    if (!readySelector) return true;
    const ok = await page.locator(readySelector).first().waitFor({ state: 'attached', timeout: 8000 }).then(() => true).catch(() => false);
    if (ok) return true;
    onLog(`레거시 화면 진입 튕김(${page.url().slice(0, 60)}) — ${i + 1}/${tries}`);
    await ensureLogin(page, { onLog });
  }
  // 고정 주소로 안 되면 내 메뉴 지도(L1)의 주소로 한 번 더 — 계정마다 메뉴 주소(seq·pid 등)가 다를 수 있다
  const alt = menuUrlFor(url);
  if (alt) {
    onLog('내 메뉴 지도의 주소로 다시 시도');
    await page.goto(alt, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    if (await page.locator(readySelector).first().waitFor({ state: 'attached', timeout: 8000 }).then(() => true).catch(() => false)) return true;
  }
  return false;
}

/** 고정 주소와 같은 화면(파일 이름 = 화면 ID)의 메뉴 지도 주소 — 고정 주소와 같거나 지도가 없으면 null */
export function menuUrlFor(url, opts = {}) {
  const m = String(url).match(/\/([A-Z0-9_]+)\.aspx/);
  if (!m) return null;
  const prefer = (String(url).match(/UWIN_CD=([A-Z])/) || [])[1] || null;
  const prog = findProgram(m[1], { prefer, ...opts });
  if (!prog) return null;
  const full = new URL(prog.url, 'https://uwin.ulsan.ac.kr').href;
  return full === url ? null : full;
}

// ── 신분(겸직 소속) 전환 ─────────────────────────────────────
/** 셸 ddlSosog에서 현재 신분 읽기. @returns {{sosogCd, buCd, cheoCd, name}} */
export async function getCurrentIdentity(page) {
  await page.locator(SHELL.sosogSelect).first().waitFor({ state: 'attached', timeout: 20000 });
  const value = await page.evaluate((sel) => {
    const s = document.querySelector(sel);
    return s && s.selectedIndex >= 0 ? s.options[s.selectedIndex].value : null;
  }, SHELL.sosogSelect);
  if (!value) throw new Error('현재 신분을 읽지 못함 (ddlSosog 선택값 없음)');
  const [cheoCd, buCd, sosogCd, ...nameParts] = value.split(' ');
  return { sosogCd, buCd, cheoCd, name: nameParts.join(' ') };
}

/** 셸 ddlSosog의 겸직 신분 목록 (읽기만, 전환하지 않음). page는 nuwin 셸에 있어야 한다.
 *  @returns {Promise<Array<{sosogCd, buCd, cheoCd, name, current: boolean}>>} */
export async function listIdentities(page) {
  await page.locator(SHELL.sosogSelect).first().waitFor({ state: 'attached', timeout: 20000 });
  return page.evaluate((sel) => {
    const s = document.querySelector(sel);
    return [...s.options].filter((o) => o.value).map((o, i) => {
      const [cheoCd, buCd, sosogCd, ...nameParts] = o.value.split(' ');
      return { sosogCd, buCd, cheoCd, name: nameParts.join(' ') || o.text.trim(), current: i === s.selectedIndex };
    });
  }, SHELL.sosogSelect);
}

/** 겸직 신분 목록 조회 흐름 (새 창 → 로그인 확인 → 목록 → 창 닫음). 예산부서를 이름으로 찾을 때 후보로 쓴다 */
export async function queryIdentities(env) {
  const page = await env.context.newPage();
  try {
    await ensureLogin(page, { onLog: env.onLog || noop });
    return await listIdentities(page);
  } finally { await page.close().catch(noop); }
}

/**
 * 신분 전환: ddlSosog 선택 → "변경 확인"·"메뉴 재구성" 모달 [확인] 클릭
 * (네이티브 confirm이 아니라 셸 자체 모달 — dialog 핸들러로는 안 잡힘)
 * → 셸 리로드 후 목표 신분 반영 대기.
 * 이미 목표 신분이면 전환 생략. page는 nuwin 셸에 있어야 한다.
 * @returns {Promise<{switched: boolean, identity: {sosogCd, buCd, cheoCd, name}}>}
 */
export async function switchIdentity(page, deptCode, { onLog = noop, optional = false } = {}) {
  const code = String(deptCode);
  const current = await getCurrentIdentity(page);
  if (current.sosogCd === code) {
    onLog(`이미 목표 신분(${current.name}) — 전환 생략`);
    return { switched: false, identity: current };
  }
  // 겸직 목록은 셸 ddlSosog에서 동적으로 읽는다 — IDENTITIES 하드코딩에 의존하지 않음
  // (다른 부서 직원도 코드 수정 없이 사용 가능)
  const optionValue = await page.evaluate(({ sel, sosogCd }) => {
    const s = document.querySelector(sel);
    const opt = [...s.options].find((o) => o.value.split(' ')[2] === sosogCd);
    return opt ? opt.value : null;
  }, { sel: SHELL.sosogSelect, sosogCd: code });
  if (!optionValue) {
    if (optional) {
      onLog(`부서코드 ${code}는 이 계정의 겸직 신분이 아님 — 신분 전환 생략 (예산부서로 취급)`);
      return { switched: false, identity: current, notIdentity: true };
    }
    const available = await page.evaluate((sel) =>
      [...document.querySelector(sel).options].map((o) => {
        const p = o.value.split(' ');
        return `${p[2]}(${p.slice(3).join(' ')})`;
      }).join(', '), SHELL.sosogSelect);
    throw new Error(`이 계정의 겸직 목록에 부서코드 ${code} 없음 — 가능: ${available}`);
  }
  const targetName = optionValue.split(' ').slice(3).join(' ');
  onLog(`신분 전환: ${current.name} → ${targetName}`);
  await page.locator(SHELL.sosogSelect).first().selectOption(optionValue);

  // 확인 모달(들)을 닫아가며 셸 리로드 후 목표 신분이 반영될 때까지 폴링
  const start = Date.now();
  while (Date.now() - start < 30000) {
    const confirmBtn = page.getByRole('button', { name: '확인', exact: true }).first();
    if (await confirmBtn.isVisible().catch(() => false)) {
      await confirmBtn.click().catch(noop);
      await page.waitForTimeout(300);
      continue;
    }
    const now = await getCurrentIdentity(page).catch(() => null);
    if (now && now.sosogCd === code) {
      onLog('신분 전환 완료');
      return { switched: true, identity: now };
    }
    await page.waitForTimeout(400);
  }
  throw new Error(`신분 전환 시간 초과 — ${targetName} 미반영`);
}

// ── 실패 처리 헬퍼 ───────────────────────────────────────────
/** 실패 시각 스크린샷을 artifacts에 남기고 파일 경로 반환 (실패해도 throw 안 함) */
export async function saveFailureShot(page, name) {
  // UWIN_NO_SCREENSHOTS=1: 화면 캡처를 디스크에 남기지 않는다 (UWIN-AI(d) 앱 — "UWIN 화면 내용을 디스크에 쓰지 않는다")
  if (process.env.UWIN_NO_SCREENSHOTS === '1') return null;
  try {
    ensureDir(ARTIFACTS_DIR);
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const file = path.join(ARTIFACTS_DIR, `${ts}-${name}.png`);
    await page.screenshot({ path: file, fullPage: true });
    return file;
  } catch {
    return null;
  }
}

/** CLI 표준 출력: 성공/실패 JSON 한 덩어리 (stdout은 JSON 전용, 로그는 stderr) */
export function emitResult(obj) {
  // CLI 출력은 Claude Code가 그대로 읽는다 — MCP 서버와 같은 기준으로 개인정보 패턴을 가린다(보안 A, 2026-09-22).
  // 치환 문구에는 따옴표·역슬래시가 없어 JSON 형식은 유지된다. 마스킹이 필요 없는 환경이면 UWIN_MCP_DATA_PROFILE=onprem 으로 끈다.
  console.log(redactForOutput(JSON.stringify(obj, null, 2)));
}

/** CLI 진행 로그(stderr) — 결과와 같은 기준으로 가린다 */
export function cliLog(message) {
  console.error(redactForOutput(message));
}

/** CLI 공통 실패 종료: 스크린샷 + JSON 에러 출력 + exit 1
 *  플로우가 error.screenshot을 미리 찍어 두었으면 그것을 쓴다. */
export async function failExit({ page = null, name = 'error', error, dialogs = [] }) {
  const screenshot = (error && error.screenshot) || (page ? await saveFailureShot(page, name) : null);
  emitResult({
    ok: false,
    error: error instanceof Error ? error.message : String(error),
    dialogs: dialogs.length ? dialogs : undefined,
    screenshot: screenshot || undefined,
  });
  process.exit(1);
}
