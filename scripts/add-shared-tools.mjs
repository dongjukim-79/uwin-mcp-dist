// 받은 도구 넣기 — 동료가 share-my-tools.mjs로 만든 공유 묶음(zip 또는 푼 폴더)을 내 설치 폴더에 넣는다.
//   node scripts/add-shared-tools.mjs <받은 zip 또는 폴더>
// 넣는 곳: files/custom/** → custom/, files/.claude/skills/<업무>/** → .claude/skills/ (그 밖의 경로는 넣지 않음)
// 이미 있는 파일은 덮어쓰지 않고 알려 준다. 전자결재·상신 흔적이 있는 파일은 넣지 않는다. UWIN에는 접속하지 않는다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';
const src = process.argv[2];
if (!src || !fs.existsSync(src)) { console.log('사용: node scripts/add-shared-tools.mjs <받은 zip 또는 폴더>'); process.exit(1); }

let dir = path.resolve(src), tmp = null;
if (/\.zip$/i.test(src)) {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'uwin-add-'));
  const r = WIN
    ? spawnSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -Force -Path '${path.resolve(src)}' -DestinationPath '${tmp}'`], { stdio: 'inherit' })
    : spawnSync('python3', ['-c', 'import sys,zipfile;zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])', path.resolve(src), tmp], { stdio: 'inherit' });
  if (r.status !== 0) { console.log('압축을 풀지 못했습니다.'); process.exit(1); }
  dir = tmp;
}
// files/ 가 있는 곳 찾기 (zip 맨 위에 묶음 폴더가 하나 더 있을 수 있음)
const find = (d, depth = 0) => {
  if (fs.existsSync(path.join(d, 'files'))) return d;
  if (depth > 2) return null;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.isDirectory()) { const f = find(path.join(d, e.name), depth + 1); if (f) return f; }
  return null;
};
const pkg = find(dir);
if (!pkg) { console.log('공유 묶음이 아닙니다 — 안에 files/ 폴더가 있어야 합니다.'); process.exit(1); }
const filesDir = path.join(pkg, 'files');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));

const added = [], skipped = [], refused = [];
for (const f of walk(filesDir)) {
  const rel = path.relative(filesDir, f).split(path.sep).join('/');
  const ok = /^custom\/[^]+/.test(rel) || /^\.claude\/skills\/[^/]+\/.+/.test(rel);
  if (!ok || rel.includes('..') || rel === 'custom/README.md' || /^custom\/_/.test(rel)) { refused.push(`${rel} (넣을 수 있는 곳: custom/, .claude/skills/)`); continue; }
  if (/btnGyeoljae|btnSendDraft|Batch\(\)|결재올림/.test(fs.readFileSync(f, 'utf8'))) { refused.push(`${rel} (전자결재 흔적 — 넣지 않음)`); continue; }
  const dst = path.join(ROOT, rel);
  if (fs.existsSync(dst)) { skipped.push(rel); continue; }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(f, dst);
  added.push(rel);
}
if (tmp) fs.rmSync(tmp, { recursive: true, force: true });

console.log(`넣음 ${added.length}개${added.length ? ':\n  ' + added.join('\n  ') : ''}`);
if (skipped.length) console.log(`\n이미 있어 건너뜀 ${skipped.length}개(내 파일은 덮어쓰지 않음):\n  ${skipped.join('\n  ')}`);
if (refused.length) console.log(`\n넣지 않음 ${refused.length}개:\n  ${refused.join('\n  ')}`);
if (fs.existsSync(path.join(pkg, 'CONTRIBUTION.md'))) console.log(`\n설명서: 묶음 안의 CONTRIBUTION.md를 먼저 읽어 보세요.`);
if (added.length) console.log('\n다음: 연결한 AI 앱을 다시 켜면 받은 도구를 말로 부를 수 있습니다. 처음 쓸 때는 "[테스트] 삭제예정"으로 저장 → 확인 → 삭제로 한 번 시험해 보세요.');
