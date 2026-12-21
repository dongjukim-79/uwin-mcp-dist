// ─────────────────────────────────────────────────────────────
//  내 업무 지도 — 프로필(소속·예산부서)과 신분별 메뉴 목록
//
//  UWIN 첫 화면(셸)은 로그인·신분 전환 때마다 그 신분의 메뉴 트리를 /api/system/menu/get 으로 받는다.
//  그 응답을 가로채 데이터 폴더에 신분별로 저장하고, 업무 도구는 화면 주소를 여기서 찾는다
//  (코드에 고정한 주소는 메뉴 목록이 없을 때만 쓴다). 화면을 따로 열지 않으므로 서버 부하가 없다.
//
//  파일 (데이터 폴더 recon-map/ — 개인 데이터, 설치 폴더 밖):
//   - profile.json      { updatedAt, user:{name}, identities:[{sosogCd,name,current}], budgetDepts:{<sosogCd>:[{code,name}]}, menus:{<sosogCd>:{count,updatedAt}} }
//   - menu-<부서코드>.json  [{system, path, id, name, url}]
// ─────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';
import { PATHS, ensureDir } from './paths.js';

export const MENU_API = '/api/system/menu/get';
const PROFILE = () => path.join(PATHS.recon, 'profile.json');
const MENU_FILE = (code) => path.join(PATHS.recon, `menu-${String(code).replace(/[^\w-]/g, '')}.json`);

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
function writeJson(f, obj) {
  ensureDir(path.dirname(f));
  fs.writeFileSync(f, JSON.stringify(obj, null, 1), { mode: 0o600 });
}

/** 셸 메뉴 API 응답(JSON) → 프로그램 목록 [{system, path, id, name, url}] (순수 함수) */
export function collectPrograms(menu) {
  const progs = new Map();
  const walk = (node, system) => {
    if (Array.isArray(node)) return node.forEach((x) => walk(x, system));
    if (!node || typeof node !== 'object') return;
    if (node.program_url) {
      progs.set(`${node.program_id}|${node.program_url}`, {
        system, path: node.path_location, id: node.program_id, name: node.program_nm, url: node.program_url,
      });
      return;
    }
    for (const k of ['children', 'LV2Menu', 'LV3Menu', 'LV4Menu']) if (node[k]) walk(node[k], system);
  };
  for (const entry of menu?.result || []) {
    // 2026-12 이후 형식: 평평한 목록 {programId, programNm, programUrl, pathLocation, systemNm, menuType…} — 필요한 칸만 남긴다(사번·IP 등은 버림)
    if (entry && entry.programId && entry.programUrl) {
      progs.set(`${entry.programId}|${entry.programUrl}`, {
        system: entry.systemNm, path: entry.pathLocation, id: entry.programId, name: entry.programNm, url: entry.programUrl,
      });
      continue;
    }
    if (!entry || !entry.jsonData) continue;
    let data; try { data = JSON.parse(entry.jsonData); } catch { continue; }
    for (const sys of data) walk(sys, sys.system_nm);
  }
  return [...progs.values()];
}

/**
 * action(로그인·신분 전환 등)을 하는 동안 셸이 받는 메뉴 응답을 잡는다.
 * @returns {Promise<object|null>} 메뉴 API JSON (못 잡으면 null)
 */
export async function captureMenuDuring(page, action, { waitMs = 15000 } = {}) {
  let captured = null;
  const onRes = async (res) => {
    if (res.url().includes(MENU_API) && res.ok()) { try { captured = await res.json(); } catch { /* 무시 */ } }
  };
  page.on('response', onRes);
  try {
    await action();
    for (let t = 0; t < waitMs && !captured; t += 300) await page.waitForTimeout(300);
  } finally { page.off('response', onRes); }
  return captured;
}

// ── 저장·읽기 ────────────────────────────────────────────────
export function loadProfile() { return readJson(PROFILE()); }
export function saveProfile(patch) {
  const merged = { ...(loadProfile() || {}), ...patch, updatedAt: new Date().toISOString() };
  writeJson(PROFILE(), merged);
  return merged;
}
export function loadMenu(sosogCd) { return sosogCd ? readJson(MENU_FILE(sosogCd)) : null; }
export function saveMenu(sosogCd, programs) {
  writeJson(MENU_FILE(sosogCd), programs);
  const p = loadProfile() || {};
  saveProfile({ menus: { ...(p.menus || {}), [sosogCd]: { count: programs.length, updatedAt: new Date().toISOString() } } });
}

/** 메뉴 목록이 하나라도 있는지 (L1 프로필·메뉴 단계를 했는지) */
export function hasMenuMap() {
  const p = loadProfile();
  return !!(p && p.menus && Object.keys(p.menus).length);
}

/**
 * 화면(프로그램 ID)을 메뉴 목록에서 찾는다. 같은 ID가 여러 계열(일반행정·원스탑 등)에 있으면 prefer(UWIN_CD 문자)로 고른다.
 * @param id 예 'CDB29U'
 * @param opts {sosogCd?: 우선 볼 신분, prefer?: 'H'|'A'|…, menus?: 테스트용 {code: programs}}
 * @returns {{id, name, path, url, system, sosogCd}|null}
 */
export function findProgram(id, { sosogCd = null, prefer = null, menus = null } = {}) {
  const all = menus || (() => {
    const p = loadProfile();
    const codes = Object.keys(p?.menus || {});
    return Object.fromEntries(codes.map((c) => [c, loadMenu(c) || []]));
  })();
  const order = [sosogCd, ...Object.keys(all).filter((c) => c !== sosogCd)].filter((c) => c && all[c]);
  for (const code of order) {
    const hits = all[code].filter((x) => x.id === id);
    if (!hits.length) continue;
    const pick = (prefer && hits.find((x) => new RegExp(`UWIN_CD=${prefer}(&|$)`).test(x.url))) || hits[0];
    return { ...pick, sosogCd: code };
  }
  return null;
}

/** 어느 신분에서 이 화면이 보이는지 (권한 사전 확인용). 메뉴 지도가 없으면 null(=모름) */
export function programAccess(id, { menus = null } = {}) {
  const all = menus || (() => {
    const p = loadProfile();
    if (!p?.menus) return null;
    return Object.fromEntries(Object.keys(p.menus).map((c) => [c, loadMenu(c) || []]));
  })();
  if (!all || !Object.keys(all).length) return null;
  return Object.keys(all).filter((c) => all[c].some((x) => x.id === id));
}

/** 메뉴 경로 표시용: "일반행정^예산관리^…" → "일반행정 > 예산관리 > …" */
export const menuPathText = (p) => String(p || '').split('^').join(' > ');

/** 신분 간 메뉴 차이: 기준 신분에 없는 화면만 [{sosogCd, programs}] (순수 함수) */
export function menuDiff(menus, baseCode) {
  const base = new Set((menus[baseCode] || []).map((x) => x.id));
  return Object.entries(menus).filter(([c]) => c !== baseCode)
    .map(([c, list]) => ({ sosogCd: c, programs: list.filter((x) => !base.has(x.id)) }));
}

// ── 업무 도구 ↔ 메뉴 화면 (권한 사전 확인용) ─────────────────
// 도구는 검증된 고정 주소로 들어가되, 메뉴 지도가 있으면 그 화면이 이 계정 어느 신분에도 없을 때 UWIN에 들어가기 전에 알린다.
// id는 메뉴에 보이는 화면 ID(바로가기 랜딩이 있으면 랜딩).
export const TOOL_SCREENS = [
  [/^(pumui_|budget_query$)/, 'CDB29U', '일반행정 > 회계관리 > 결의서관리 > 내부품의작성'],
  [/^budget_(status|usage)$/, 'CCF004', '일반행정 > 예산관리 > 예산집행관리 > 예산대비집행실적조회(G)'],
  [/^budget_request$/, 'CCB010', '일반행정 > 예산관리 > 예산요구관리 > 예산신청(G)'],
  [/^chuljang_/, 'CAC27S', '일반행정 > 직원인사 > 복무관리 > 출장신청및정산'],
  [/^chulip_/, 'CIH05S', '원스탑 > 총무업무 > 출입권한신청'],
  [/^jisik_/, 'EDE26A', '원스탑 > 지식재산권 > 지식재산권신고'],
  [/^jeonyong_/, 'CCD005', '일반행정 > 예산관리 > 예산사용관리 > 예산전용신청(G)'],
  [/^jeomgeom_/, 'CUC002', '일반행정 > 산업안전 > 안전보건점검 > 일일자율점검'],
  [/^gyogwa_/, 'SDB001', '글로컬학사행정 > 교과과정 > 교과과정관리 > 교과과정등록'],
  [/^gyeongjosa_/, 'CIC05U', '원스탑 > 교직원복지 > 경조사게시판'],
];

/** 도구 이름 → 권한 없음 안내(문자열) 또는 null(있음·모름). menus는 테스트용 */
export function toolAccessProblem(toolName, { menus = null } = {}) {
  const hit = TOOL_SCREENS.find(([re]) => re.test(toolName));
  if (!hit) return null;
  const access = programAccess(hit[1], { menus });
  if (access === null || access.length) return null; // 지도 없음(모름) 또는 어느 신분에서든 보임
  return `이 계정에는 [${hit[2]}](${hit[1]}) 메뉴가 어느 소속(신분)에도 없습니다 — UWIN 권한 밖의 업무라 진행하지 않았습니다. `
    + '최근에 권한을 받았다면 menu_refresh로 메뉴 목록을 새로 받은 뒤 다시 시도하세요.';
}
