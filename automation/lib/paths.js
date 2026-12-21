// ─────────────────────────────────────────────────────────────
//  데이터 폴더 경로 — 개인·ERP 산출물을 저장소(설치) 폴더 밖에 둔다
//
//  왜: 코딩 AI(Claude Code·Codex 등)는 프로젝트 폴더의 파일을 읽는다. 세션·실패 스크린샷·
//  메뉴 지도·설정을 폴더 안에 두면 개발 중에 개인·ERP 데이터가 코드와 섞이므로 폴더 밖에 둔다.
//
//  위치 (UWIN_DATA_DIR로 재지정 가능 — 테스트·별도 설치용):
//   - macOS   ~/Library/Application Support/UWIN-MCP
//   - Windows %LOCALAPPDATA%\UWIN-MCP
//   - Linux   ${XDG_DATA_HOME:-~/.local/share}/uwin-mcp
//
//  구버전(0.3.6 이전)은 설치 폴더 안(automation/·docs/recon-map)에 두었으므로,
//  UWIN_DATA_DIR이 없을 때 1회 이전한다. 세션 파일은 옮기지 않고 파기한다(다시 로그인).
//
//  CLI: node automation/lib/paths.js [root|state|artifacts|recon|tmp|logs|config]
// ─────────────────────────────────────────────────────────────
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '../..');

function defaultDataRoot() {
  const home = os.homedir();
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'UWIN-MCP');
  if (process.platform === 'win32') {
    return path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'UWIN-MCP');
  }
  return path.join(process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'uwin-mcp');
}

export const DATA_ROOT = process.env.UWIN_DATA_DIR || defaultDataRoot();

export const PATHS = {
  root: DATA_ROOT,
  state: path.join(DATA_ROOT, '.state'),         // 세션(쿠키) 파일
  artifacts: path.join(DATA_ROOT, 'artifacts'),  // 실패 스크린샷
  recon: path.join(DATA_ROOT, 'recon-map'),      // L1 메뉴 지도·L2 화면 구조
  tmp: path.join(DATA_ROOT, 'tmp'),              // 스킬이 쓰는 plan.json 등
  logs: path.join(DATA_ROOT, 'logs'),            // 감사 로그(예정)
  gwdocs: path.join(DATA_ROOT, 'gw-docs'),       // 그룹웨어에서 받은 공문 본문·첨부(기록물)
  config: path.join(DATA_ROOT, 'config.json'),   // 개인 설정
};

/** 데이터 폴더를 소유자 전용(0700)으로 만든다. */
export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function moveInto(src, dest) {
  if (!fs.existsSync(src) || fs.existsSync(dest)) return false;
  ensureDir(path.dirname(dest));
  try {
    fs.renameSync(src, dest);
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    fs.cpSync(src, dest, { recursive: true });
    fs.rmSync(src, { recursive: true, force: true });
  }
  return true;
}

/** 구버전 설치 폴더 안의 개인 데이터를 데이터 폴더로 1회 이전 */
function migrateLegacy() {
  if (process.env.UWIN_DATA_DIR) return; // 명시 지정은 이전 대상 아님
  const marker = path.join(DATA_ROOT, '.migrated-from-install-dir');
  if (fs.existsSync(marker)) return;
  try {
    ensureDir(DATA_ROOT);
    const moved = [];
    const legacy = path.join(ROOT, 'automation');
    if (moveInto(path.join(legacy, 'config.json'), PATHS.config)) moved.push('config.json');
    if (moveInto(path.join(legacy, 'artifacts'), PATHS.artifacts)) moved.push('artifacts');
    const legacyRecon = path.join(ROOT, 'docs', 'recon-map');
    for (const name of ['scan-raw.json', 'scan-report.md', 'scan-log.txt', 'l2']) {
      if (moveInto(path.join(legacyRecon, name), path.join(PATHS.recon, name))) moved.push(`recon-map/${name}`);
    }
    // 세션은 옮기지 않는다 — 인증정보를 복제하지 않고 파기 후 재로그인
    fs.rmSync(path.join(legacy, '.state'), { recursive: true, force: true });
    fs.writeFileSync(marker, `${new Date().toISOString()} ${moved.join(', ')}\n`, { mode: 0o600 });
    if (moved.length) console.error(`[paths] 설치 폴더의 개인 데이터를 ${DATA_ROOT} 로 옮겼습니다: ${moved.join(', ')}`);
  } catch (e) {
    console.error(`[paths] 구버전 데이터 이전 실패 (계속 진행): ${e.message}`);
  }
}

migrateLegacy();

// CLI: 경로 출력 (스킬·에이전트 지침에서 사용)
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const key = process.argv[2] || 'root';
  if (!PATHS[key]) {
    console.error(`알 수 없는 키: ${key} (가능: ${Object.keys(PATHS).join(', ')})`);
    process.exit(1);
  }
  if (key !== 'config') ensureDir(PATHS[key]);
  console.log(PATHS[key]);
}
