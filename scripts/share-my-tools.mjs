// 내 도구 공유 묶음 만들기 — 내가 만든 도구(custom/·스킬)를 동료나 제작자에게 보낼 zip 하나로 묶는다.
//   node scripts/share-my-tools.mjs [기능 이름]       예: node scripts/share-my-tools.mjs 시설예약
// 만드는 것: 바탕화면(없으면 홈)의 uwin-mcp-contrib_<기능>_v<버전>_<날짜>.zip
//   = CONTRIBUTION.md(설명서 — 빈칸은 직접 채우기) + files/<원래 경로>(custom/의 내 파일, 배포판 표준이 아닌 .claude/skills/<업무>)
// 넣지 않는 것: 배포판에 원래 있는 파일(custom/README.md·_예시_…, 표준 스킬), 데이터 폴더(세션·지도·설정), node_modules
// 묶은 뒤 식별값(이메일·전화·주민번호 모양)·전자결재 버튼 흔적을 찾아 알려 준다(고치지는 않음). UWIN에는 접속하지 않는다.
// 받은 사람은: node scripts/add-shared-tools.mjs <받은 zip>   (설치 폴더의 custom/에 넣어 줌, 내 파일은 덮어쓰지 않음)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';
const STANDARD_SKILLS = new Set(['pumui', 'jeonyong']); // 배포판에 원래 있는 스킬
const ver = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'build-info.json'), 'utf8')).distVersion; } catch { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version; } })();

const walk = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(d, e.name);
  if (e.name === 'node_modules' || e.name.startsWith('.')) return [];
  return e.isDirectory() ? walk(p) : [p];
}) : []);
const files = [
  ...walk(path.join(ROOT, 'custom')).filter((f) => {
    const rel = path.relative(path.join(ROOT, 'custom'), f);
    return rel !== 'README.md' && !path.basename(f).startsWith('_');
  }),
  ...(fs.existsSync(path.join(ROOT, '.claude', 'skills')) ? fs.readdirSync(path.join(ROOT, '.claude', 'skills'))
    .filter((n) => !STANDARD_SKILLS.has(n)).flatMap((n) => walk(path.join(ROOT, '.claude', 'skills', n))) : []),
];
if (!files.length) {
  console.log('공유할 내 도구가 없습니다 — custom/ 에 만든 도구(.js)나 .claude/skills/<업무>/SKILL.md 가 있어야 합니다(custom/README.md 참고).');
  process.exit(1);
}

// 도구 이름(api.tool('이름' …))
const tools = [];
for (const f of files.filter((x) => /\.m?js$/.test(x))) {
  for (const m of fs.readFileSync(f, 'utf8').matchAll(/api\.tool\(\s*['"`]([a-z0-9_]+)['"`]/g)) tools.push(m[1]);
}
const name = (process.argv[2] || tools[0] || 'my-tools').replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 40);
const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
const base = `uwin-mcp-contrib_${name}_v${ver}_${date}`;
const desk = [path.join(os.homedir(), 'Desktop'), path.join(os.homedir(), 'OneDrive', 'Desktop'), path.join(os.homedir(), '바탕 화면'), os.homedir()].find((d) => fs.existsSync(d));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'uwin-share-'));
const pkg = path.join(work, base);
for (const f of files) {
  const dst = path.join(pkg, 'files', path.relative(ROOT, f));
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(f, dst);
}

// 안전 점검 — 보고만
const warn = [];
const rules = [
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z.]{2,}/, '이메일'],
  [/01[016789][-\s.]?\d{3,4}[-\s.]?\d{4}/, '휴대전화'],
  [/\d{6}[-\s]?[1-8]\d{6}/, '주민·외국인등록번호 모양'],
  [/btnGyeoljae|btnSendDraft|Batch\(\)|상신|결재올림/, '전자결재·상신 흔적 — 넣지 말 것'],
  [/password|passwd|비밀번호\s*[:=]/i, '비밀번호'],
];
for (const f of files) {
  fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
    for (const [re, label] of rules) if (re.test(line)) warn.push(`${path.relative(ROOT, f)}:${i + 1} — ${label}`);
  });
}

const rel = files.map((f) => path.relative(ROOT, f).split(path.sep).join('/'));
fs.writeFileSync(path.join(pkg, 'CONTRIBUTION.md'), `# 기여: ${name}
- 기준 버전: v${ver}
- 만든 사람: (이름 또는 별칭) / 소속(선택)
- 비교 방법: share-my-tools.mjs로 custom/·스킬만 묶음(custom 밖 변경은 넣지 않음)

## 무엇을 자동화하나
(UWIN 메뉴 경로, 화면 주소의 pid 값, 하는 일 2~3줄)

## 어디까지 자동화하나
(어떤 상태까지 저장하는지. 결재·상신·제출·승인 버튼은 누르지 않는다는 것을 확인해 적기)

## 쓰는 법
- 도구: ${tools.length ? tools.map((t) => `\`${t}\``).join(', ') : '(없음 — 스킬 문서만)'}
- AI 앱에서 하는 말 예시: (2~3개)
- 받은 사람: \`node scripts/add-shared-tools.mjs <이 zip>\` → AI 앱 다시 켜기

## 테스트한 것
("[테스트] 삭제예정" 제목으로 저장 → 확인 → 삭제까지 해 봤는지, 날짜, 결과)

## 파일
${rel.map((r) => `- \`${r}\` — (한 줄 설명)`).join('\n')}

## 식별값·업무 내용 위치 (자동 점검 결과)
${warn.length ? warn.map((w) => `- ${w}`).join('\n') : '- 찾은 것 없음'}

## 알려진 문제·부탁
(안 되는 경우, 제작자에게 바라는 것)
`);

// 압축 — macOS·Linux는 python3 zipfile(한글 파일명), Windows는 PowerShell
const zip = path.join(desk, `${base}.zip`);
const r = WIN
  ? spawnSync('powershell', ['-NoProfile', '-Command', `Compress-Archive -Force -Path '${pkg}' -DestinationPath '${zip}'`], { stdio: 'inherit' })
  : spawnSync('python3', ['-c', `import os,sys,zipfile
src,dst=sys.argv[1],sys.argv[2];top=os.path.dirname(src)
with zipfile.ZipFile(dst,'w',zipfile.ZIP_DEFLATED) as z:
  for d,_,fs in os.walk(src):
    for f in fs: p=os.path.join(d,f); z.write(p,os.path.relpath(p,top))`, pkg, zip], { stdio: 'inherit' });
fs.rmSync(work, { recursive: true, force: true });
if (r.status !== 0) { console.log('압축에 실패했습니다.'); process.exit(1); }

console.log(`\n공유 묶음을 만들었습니다: ${zip}`);
console.log(`  담은 파일 ${rel.length}개 · 도구 ${tools.length}개${tools.length ? ` (${tools.join(', ')})` : ''}`);
if (warn.length) {
  console.log('\n⚠ 보내기 전에 확인하세요 (사람·부서를 알아볼 수 있는 값이나 결재 흔적):');
  for (const w of warn.slice(0, 20)) console.log('  - ' + w);
}
console.log('\n다음:');
console.log('  1) zip 안의 CONTRIBUTION.md 빈칸(무엇을·어디까지·테스트)을 채우면 받는 사람이 이해하기 쉽습니다.');
console.log('  2) 동료에게: 메신저·공유폴더로 전달 → 받은 사람은 node scripts/add-shared-tools.mjs <zip>');
console.log('  3) 모두가 함께 쓰도록: 제작자(dongjukim@ulsan.ac.kr)에게 메일로 보내 주세요 — 다음 배포판 공통 업무로 넣고 이름을 "함께 만든 사람들"에 올립니다.');
