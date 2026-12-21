// ─────────────────────────────────────────────────────────────
//  UWIN 조작 잠금 — 한 PC에서 한 프로그램만 UWIN 브라우저를 띄운다
//
//  UWIN은 계정당 서버 세션이 하나라(11차 정찰) 두 프로그램이 동시에 조작하면 신분이
//  꼬인다. Claude Desktop·Codex·원격 클라이언트(HTTP 모드)·CLI가 같은 코드로 각자 MCP
//  프로세스를 띄울 수 있으므로, 프로세스 간 잠금 파일로 막는다.
//
//  - launch()가 브라우저를 띄우기 전에 획득, 브라우저가 닫히면 해제
//  - 같은 프로세스 안에서는 재진입 가능(로그인 임시 창 등)
//  - 잠금 주인 프로세스가 죽었으면(비정상 종료) 자동으로 넘겨받는다
// ─────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';
import { DATA_ROOT, ensureDir } from './paths.js';

const LOCK_PATH = path.join(DATA_ROOT, 'uwin.lock');
let holds = 0;

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

function ownerLabel() {
  if (process.env.UWIN_MCP_OWNER) return process.env.UWIN_MCP_OWNER;
  const script = path.basename(process.argv[1] || 'node');
  if (script === 'server.js') return process.argv.includes('--http') ? 'UWIN MCP (HTTP 모드)' : 'UWIN MCP (AI 앱 커넥터)';
  return `CLI ${script}`;
}

function readLock() {
  try { return JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8')); } catch { return null; }
}

/** 잠금 획득. 다른 살아 있는 프로세스가 쥐고 있으면 사람이 읽을 수 있는 오류를 던진다. */
export function acquireUwinLock() {
  if (holds > 0) { holds += 1; return; }
  ensureDir(DATA_ROOT);
  const mine = JSON.stringify({ pid: process.pid, owner: ownerLabel(), at: new Date().toISOString() });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(LOCK_PATH, mine, { flag: 'wx', mode: 0o600 });
      holds = 1;
      return;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const cur = readLock();
      if (cur && cur.pid !== process.pid && alive(cur.pid)) {
        const err = new Error(
          `다른 프로그램이 UWIN을 사용 중입니다 — ${cur.owner} (pid ${cur.pid}, ${cur.at} 시작). ` +
          'UWIN은 계정당 세션이 하나라 동시에 조작할 수 없습니다. 그 앱에서 "로그아웃"이라고 말하거나 앱을 종료한 뒤 다시 시도하세요. '
          + `그 프로그램을 이미 껐는데도 이 안내가 계속 나오면(강제 종료로 잠금이 남은 경우) 잠금 파일 ${LOCK_PATH} 을 지운 뒤 다시 시도하세요.`,
        );
        err.code = 'UWIN_LOCKED';
        throw err;
      }
      fs.rmSync(LOCK_PATH, { force: true }); // 주인이 없거나 죽은 잠금 — 넘겨받는다
    }
  }
  throw new Error('UWIN 조작 잠금을 얻지 못했습니다 — 잠시 후 다시 시도하세요.');
}

/** 잠금 해제 (내가 쥔 잠금일 때만 파일 삭제) */
export function releaseUwinLock() {
  if (holds === 0) return;
  holds -= 1;
  if (holds > 0) return;
  const cur = readLock();
  if (cur && cur.pid === process.pid) fs.rmSync(LOCK_PATH, { force: true });
}

// 프로세스가 어떻게 끝나든 내 잠금은 남기지 않는다
process.on('exit', () => {
  if (holds > 0) {
    holds = 1;
    releaseUwinLock();
  }
});
