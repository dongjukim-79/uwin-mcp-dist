// UWIN MCP 설치 본체 — 윈도우·맥·리눅스 공용. 각 OS 설치 파일(install-windows.bat / install-mac.command / install-linux.sh)은
// Node.js 20 이상인지만 확인하고 이 파일을 부른다. (윈도우 배치 파일에 한글을 넣으면 cmd가 줄을 잘못 읽는 버그가 있어
// 안내 문구는 모두 여기서 출력한다 — 2026-12-15 msc 실측)
//
//   [1/5] 홈 폴더의 UWIN-MCP로 복사 (UWIN_MCP_INSTALL_DIR로 바꿀 수 있음) — 직접 만든 파일은 그대로 둔다
//   [2/5] 패키지 설치(npm ci)  [3/5] 자동화 브라우저(Chromium)  [4/5] 찾은 AI 앱에 연결  [5/5] 설치 확인
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// 경로 비교는 실제 경로로 — 홈·임시 폴더가 심볼릭 링크(맥 /var → /private/var, 리눅스 /home 연결 등)면
// 같은 폴더를 다른 폴더로 보고 자기 자신에게 복사하다 실패한다(2026-12-15 설치 시나리오 검사에서 발견).
// 아직 없는 경로는 있는 데까지 실제 경로로 바꾸고 나머지를 붙인다.
function realish(p) {
  const abs = path.resolve(p);
  let head = abs; const rest = [];
  while (!fs.existsSync(head)) { const up = path.dirname(head); if (up === head) return abs; rest.unshift(path.basename(head)); head = up; }
  try { return path.join(fs.realpathSync(head), ...rest); } catch { return abs; }
}
const SRC = realish(path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const TARGET = realish(process.env.UWIN_MCP_INSTALL_DIR || path.join(os.homedir(), 'UWIN-MCP'));
const WIN = process.platform === 'win32';
const line = '═══════════════════════════════════════════';
const fail = (msg) => { console.log(`\n✗ ${msg}`); process.exit(1); };
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { stdio: 'inherit', shell: WIN, cwd: TARGET, ...opts }).status === 0;

if (!fs.existsSync(path.join(SRC, 'package.json'))) fail('압축을 먼저 풀고, 풀린 UWIN-MCP 폴더 안의 설치 파일을 실행하세요.');
console.log(line);
console.log('  UWIN MCP 설치를 시작합니다');
console.log(`  설치 위치: ${TARGET}`);
console.log(line);
console.log(`Node.js ${process.version} 확인`);

console.log('\n[1/5] 설치 위치로 복사');
const same = path.relative(SRC, TARGET) === '';
const inside = (child, parent) => { const r = path.relative(parent, child); return r !== '' && r.split(path.sep)[0] !== '..' && !path.isAbsolute(r); };
if (same) console.log('  이 폴더가 곧 설치 위치입니다 — 이 폴더는 지우지 마세요.');
else {
  if (inside(TARGET, SRC)) fail(`설치 위치가 압축 푼 폴더 안에 있습니다 — ${TARGET}`);
  if (inside(SRC, TARGET)) fail(`설치 폴더(${TARGET}) 안에 압축을 풀었습니다 — 다운로드 폴더 등 다른 곳에 풀고 그 안의 설치 파일을 다시 실행하세요.`);
  try {
    fs.mkdirSync(TARGET, { recursive: true });
    // 덮어쓰기만 한다(지우지 않음) — 직접 만든 스킬·코드는 남는다. node_modules는 새로 설치하므로 복사하지 않는다
    fs.cpSync(SRC, TARGET, { recursive: true, force: true, filter: (p) => path.basename(p) !== 'node_modules' });
  } catch (e) { fail(`복사 실패 — ${TARGET} 에 쓸 수 있는지 확인하세요 (${e.message})`); }
  for (const f of ['install-mac.command', 'install-linux.sh']) { try { fs.chmodSync(path.join(TARGET, f), 0o755); } catch { /* 그 OS 파일 아님 */ } }
  console.log(`  ${SRC} → ${TARGET} (직접 만든 파일은 그대로 둡니다)`);
}

console.log('\n[2/5] 패키지 설치 (1~2분)');
if (!run('npm', ['ci', '--no-fund', '--no-audit'])) fail('패키지 설치 실패 — 네트워크를 확인하고, 설치 폴더를 다른 프로그램(AI 앱 등)이 쓰고 있으면 끄고 다시 실행하세요.');

console.log('\n[3/5] 자동화 브라우저(Chromium) 설치 (1~2분)');
if (!run('npx', ['playwright', 'install', 'chromium'])) fail('브라우저 설치 실패 — 네트워크를 확인하세요.');

console.log('\n[4/5] AI 앱 연결');
const connected = run(process.execPath, [path.join(TARGET, 'scripts', 'connect-clients.mjs'), '--auto'], { shell: false });

console.log('\n[5/5] 설치 확인');
const ok = run(process.execPath, [path.join(TARGET, 'scripts', 'check-install.mjs')], { shell: false });

console.log(`\n${line}`);
console.log(ok ? `  설치 완료!  위치: ${TARGET}` : '  설치는 끝났지만 확인에서 문제가 있습니다 — 위의 ✗ 줄을 보세요.');
if (!connected) console.log('  연결하지 못한 AI 앱이 있습니다 — [4/5]의 ✗ 줄 안내대로 연결만 다시 하세요.');
if (!same) console.log(`  압축 푼 폴더(${SRC})는 이제 지워도 됩니다.`);
console.log('  다음: 연결한 AI 앱을 다시 켜고 "내 업무 지도 만들어줘"라고 말하세요.');
if (process.platform === 'linux') console.log('  리눅스는 로그인 창을 띄울 수 있는 화면(데스크톱) 세션에서 쓰세요.');
console.log(`  사용법: ${path.join(TARGET, 'UWIN MCP 설치·사용 매뉴얼.html')}`);
console.log(line);
process.exit(ok ? 0 : 1);
