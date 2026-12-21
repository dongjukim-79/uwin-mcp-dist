// AI 앱 연결 — UWIN-MCP를 AI 앱에 등록한다.
//   지원: Claude Desktop · Claude Code · Codex(ChatGPT 계정) · Gemini CLI · LM Studio
//   리눅스는 터미널 도구(Claude Code · Codex · Gemini CLI)만 연결한다 — 데스크톱 앱은 대상이 아니다(2026-12-15 사용자 결정)
//   node scripts/connect-clients.mjs                 찾은 앱과 연결 명령만 보여 준다(아무것도 바꾸지 않음)
//   node scripts/connect-clients.mjs --auto          찾은 앱 모두에 연결 (설치 파일이 부른다)
//   node scripts/connect-clients.mjs --apps claude,claude-code,codex,gemini,lmstudio   고른 앱만 연결
//   (예전 옵션 --local = lmstudio, --external claude,codex,gemini 도 그대로 받는다)
// Claude Desktop이 켜져 있으면 설정을 쓰지 않는다 — 켜진 채 고치면 앱이 끝날 때 덮어쓴다. 터미널에서 실행 중이면
// 종료를 부탁하고 Enter를 기다렸다가 다시 확인한다.
// 테스트용 재지정: UWIN_MCP_CLAUDE_CONFIG / UWIN_MCP_CODEX_TOML / UWIN_MCP_GEMINI_CONFIG / UWIN_MCP_LMSTUDIO_CONFIG,
//   UWIN_MCP_CLAUDE_CODE=skip(Claude Code 등록 안 함), UWIN_MCP_NO_PROMPT=1(Enter 기다리지 않음)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { execFileSync, execSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const serverPath = path.join(ROOT, 'mcp', 'server.js');
if (!fs.existsSync(serverPath)) {
  console.error(`오류: MCP 서버를 찾을 수 없습니다 — ${serverPath}`);
  process.exit(1);
}
// AI 앱은 셸 PATH를 물려받지 않아 'node'만 적으면 못 찾는 경우가 있다(nvm·Homebrew·nvm-windows) — 이 node의 절대경로를 쓴다
const NODE = process.execPath;
const SERVER_NAME = 'UWIN-MCP';
const home = os.homedir();
const WIN = process.platform === 'win32';
const MAC = process.platform === 'darwin';
const results = [];
const exists = (p) => { try { return fs.existsSync(p); } catch { return false; } };

const backup = (file) => {
  if (!exists(file)) return;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 16);
  fs.copyFileSync(file, `${file}.bak-${stamp}`);
};

function onPath(cmd) {
  try {
    execFileSync(WIN ? 'where' : 'which', [cmd], { stdio: 'ignore', windowsHide: true });
    return true;
  } catch { return false; }
}

// ── 앱별 경로 ────────────────────────────────────────────────
// Claude Desktop — Windows는 일반 설치판(%APPDATA%\Claude)과 Store(MSIX) 설치판(%LOCALAPPDATA%\Packages\*Claude*\LocalCache\Roaming\Claude)
function claudeDesktopConfigPath() {
  if (process.env.UWIN_MCP_CLAUDE_CONFIG) return process.env.UWIN_MCP_CLAUDE_CONFIG;
  if (MAC) return path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
  if (!WIN) return path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Claude', 'claude_desktop_config.json');
  const roaming = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const candidates = [path.join(roaming, 'Claude')];
  const packages = path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Packages');
  try { for (const d of fs.readdirSync(packages)) if (/claude/i.test(d)) candidates.push(path.join(packages, d, 'LocalCache', 'Roaming', 'Claude')); } catch { /* 없음 */ }
  const found = candidates.find((d) => exists(d));
  return path.join(found || candidates[0], 'claude_desktop_config.json');
}
/** Claude Desktop이 설치돼 있는가 (한 번도 안 켰으면 설정 폴더가 없을 수 있다) */
function claudeDesktopInstalled() {
  if (process.env.UWIN_MCP_CLAUDE_CONFIG) return exists(path.dirname(process.env.UWIN_MCP_CLAUDE_CONFIG));
  if (exists(path.dirname(claudeDesktopConfigPath()))) return true;
  if (MAC) return exists('/Applications/Claude.app') || exists(path.join(home, 'Applications', 'Claude.app'));
  if (WIN) {
    const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    return exists(path.join(local, 'AnthropicClaude')) || exists(path.join(local, 'Programs', 'Claude'));
  }
  return false; // 리눅스는 공식 데스크톱 앱이 없다
}
function claudeDesktopRunning() {
  if (process.env.UWIN_MCP_CLAUDE_CONFIG) return false; // 시험용 경로면 실제 앱과 무관
  try {
    if (WIN) {
      // Claude Code 네이티브판도 claude.exe라 실행 파일 위치로 Desktop만 고른다(…\.local\bin\claude.exe는 Claude Code)
      const paths = execFileSync('powershell', ['-NoProfile', '-Command', '(Get-Process claude -ErrorAction SilentlyContinue).Path'], { encoding: 'utf8', windowsHide: true });
      return paths.split(/\r?\n/).some((x) => /AnthropicClaude|WindowsApps|\\Programs\\Claude\\/i.test(x) && !/\\\.local\\bin\\/i.test(x));
    }
    if (MAC) return /\/Claude\.app\/Contents\/MacOS\/Claude$/m.test(execFileSync('ps', ['-axo', 'comm'], { encoding: 'utf8' }));
  } catch { /* 없음 */ }
  return false;
}
const codexToml = () => process.env.UWIN_MCP_CODEX_TOML || path.join(home, '.codex', 'config.toml');
const geminiJson = () => process.env.UWIN_MCP_GEMINI_CONFIG || path.join(home, '.gemini', 'settings.json');
const lmstudioJson = () => process.env.UWIN_MCP_LMSTUDIO_CONFIG || path.join(home, '.lmstudio', 'mcp.json');

// ── 등록 ────────────────────────────────────────────────────
function writeJsonServer(label, configPath) {
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  let config = {};
  if (exists(configPath)) {
    try { config = JSON.parse(fs.readFileSync(configPath, 'utf8') || '{}'); }
    catch { results.push(`✗ ${label}: 기존 설정 파일이 올바른 JSON이 아니라 건너뜀 (${configPath})`); return false; }
    backup(configPath);
  }
  config.mcpServers = config.mcpServers || {};
  config.mcpServers[SERVER_NAME] = { command: NODE, args: [serverPath] };
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
  results.push(`✓ ${label}: 연결함 (${configPath})`);
  return true;
}
function writeCodex() {
  const p = codexToml();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  let text = exists(p) ? fs.readFileSync(p, 'utf8') : '';
  if (text) backup(p);
  text = text.replace(/^\[mcp_servers\.uwin(?:\.[^\]]*)?\]\s*\n(?:(?!^\[).*\n?)*/gm, ''); // 기존 uwin 섹션(하위 표 포함) 교체
  const section = `\n[mcp_servers.uwin]\ncommand = ${JSON.stringify(NODE)}\nargs = [${JSON.stringify(serverPath)}]\ntool_timeout_sec = 600\n`;
  fs.writeFileSync(p, text.trimEnd() + '\n' + section);
  results.push(`✓ Codex(ChatGPT 계정): 연결함 (${p})`);
}
function writeClaudeCode() {
  if (process.env.UWIN_MCP_CLAUDE_CODE === 'skip') { results.push('· Claude Code: 건너뜀(UWIN_MCP_CLAUDE_CODE=skip)'); return; }
  // 윈도우의 claude는 claude.cmd/.exe라 셸로 부르는데, 셸은 인자를 따옴표 없이 이어 붙인다 — 공백 든 경로(C:\Program Files\…)가
  // 잘리지 않게 직접 따옴표를 쳐서 한 줄 명령으로 넘긴다(2026-12-15 검토 H1)
  const q = (a) => (/[\s"&()^%!]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);
  const run = (args) => (WIN
    ? execSync(['claude', ...args].map(q).join(' '), { stdio: 'pipe', encoding: 'utf8', windowsHide: true })
    : execFileSync('claude', args, { stdio: 'pipe', encoding: 'utf8' }));
  try { run(['mcp', 'remove', SERVER_NAME, '--scope', 'user']); } catch { /* 처음 등록 */ }
  try {
    run(['mcp', 'add', '--scope', 'user', SERVER_NAME, '--', NODE, serverPath]);
    let got = null;
    try { got = run(['mcp', 'get', SERVER_NAME]); } catch { /* get이 없는 판 */ }
    const norm = (t) => String(t).replace(/\\\\/g, '\\');
    if (got !== null && !norm(got).includes(serverPath)) {
      results.push(`✗ Claude Code: 등록은 됐지만 경로가 다르게 들어갔습니다 — 터미널에서 직접: claude mcp add --scope user ${SERVER_NAME} -- "${NODE}" "${serverPath}"`);
      return;
    }
    results.push('✓ Claude Code: 연결함 (모든 폴더에서 사용 — claude mcp list 로 확인)');
  } catch (e) {
    results.push(`✗ Claude Code: 등록 실패 — ${String(e.stderr || e.message).split('\n')[0].slice(0, 160)}`);
  }
}

// 예전 판(압축 푼 자리에서 바로 설치하던 beta.5 이하)이 연결돼 있었으면 그 폴더를 알려 준다 — 직접 만든 파일 옮기기 안내
function previousInstallDirs() {
  const found = new Set();
  const add = (arg) => {
    if (!arg) return;
    const dir = path.resolve(String(arg), '..', '..');
    if (!exists(path.join(dir, 'mcp', 'server.js'))) return;
    let same = false; // 링크 경로로 적혀 있어도 같은 폴더면 예전 판이 아니다
    try { same = path.relative(fs.realpathSync(dir), fs.realpathSync(ROOT)) === ''; } catch { /* */ }
    if (!same) found.add(dir);
  };
  for (const f of [claudeDesktopConfigPath(), geminiJson(), lmstudioJson()]) {
    try { add(JSON.parse(fs.readFileSync(f, 'utf8')).mcpServers?.[SERVER_NAME]?.args?.[0]); } catch { /* 없음 */ }
  }
  try {
    const m = fs.readFileSync(codexToml(), 'utf8').match(/^\[mcp_servers\.uwin\][^[]*?args\s*=\s*\[\s*"((?:[^"\\]|\\.)*)"/m);
    if (m) add(JSON.parse(`"${m[1]}"`));
  } catch { /* 없음 */ }
  return [...found];
}

async function waitEnter(msg) {
  if (process.env.UWIN_MCP_NO_PROMPT === '1' || !process.stdin.isTTY) return false;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  await new Promise((r) => rl.question(msg, () => r()));
  rl.close();
  return true;
}
async function connectClaudeDesktop() {
  for (let i = 0; claudeDesktopRunning(); i++) {
    if (i >= 3 || !(await waitEnter('  Claude Desktop이 켜져 있습니다. 앱을 완전히 종료(메뉴의 종료/Quit — 창 닫기가 아님)한 뒤 Enter를 누르세요... '))) {
      results.push('✗ Claude Desktop: 켜져 있어서 등록하지 않음 — 앱을 완전히 종료한 뒤 다시 실행하세요: '
        + `"${NODE}" "${path.join(here, 'connect-clients.mjs')}" --apps claude`);
      return;
    }
  }
  writeJsonServer('Claude Desktop', claudeDesktopConfigPath());
}

const ALL_APPS = {
  claude: { label: 'Claude Desktop', found: claudeDesktopInstalled, connect: connectClaudeDesktop },
  'claude-code': { label: 'Claude Code', found: () => process.env.UWIN_MCP_CLAUDE_CODE !== 'skip' && onPath('claude'), connect: writeClaudeCode },
  codex: { label: 'Codex(ChatGPT 계정)', found: () => exists(path.dirname(codexToml())) || onPath('codex'), connect: writeCodex },
  gemini: { label: 'Gemini CLI', found: () => exists(path.dirname(geminiJson())) || onPath('gemini'), connect: () => writeJsonServer('Gemini CLI', geminiJson()) },
  lmstudio: { label: 'LM Studio', found: () => exists(path.dirname(lmstudioJson())), connect: () => writeJsonServer('LM Studio', lmstudioJson()) },
};
const LINUX = process.platform === 'linux';
const APPS = LINUX
  ? Object.fromEntries(['claude-code', 'codex', 'gemini'].map((k) => [k, ALL_APPS[k]]))
  : ALL_APPS;

// ── 인자 ────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const val = (flag) => { const i = argv.indexOf(flag); return i >= 0 ? (argv[i + 1] || '') : null; };
let want = [];
if (argv.includes('--auto')) want = Object.keys(APPS).filter((k) => APPS[k].found());
if (val('--apps') !== null) want.push(...val('--apps').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean));
if (argv.includes('--local')) want.push('lmstudio');
if (val('--external') !== null) {
  const v = val('--external').toLowerCase();
  want.push(...(v === 'all' ? ['claude', 'codex', 'gemini'] : v.split(',').map((s) => s.trim()).filter(Boolean)));
}
want = [...new Set(want)];
const bad = want.filter((k) => !APPS[k]);
if (bad.length) {
  const why = LINUX && bad.every((k) => ALL_APPS[k]) ? ' — 리눅스에서는 터미널 도구만 연결합니다' : '';
  console.error(`오류: 연결할 수 없는 앱 ${bad.join(', ')}${why} (쓸 수 있는 이름: ${Object.keys(APPS).join(', ')})`); process.exit(1);
}

const self = `"${NODE}" "${path.join(here, 'connect-clients.mjs')}"`;
if (!argv.length) {
  console.log('찾은 AI 앱:');
  for (const [k, a] of Object.entries(APPS)) console.log(`  ${a.found() ? '✓' : '·'} ${a.label}${a.found() ? '' : ' (없음)'}   (--apps ${k})`);
  console.log('');
  console.log('찾은 앱 모두 연결:  ' + self + ' --auto');
  console.log('골라서 연결:        ' + self + ` --apps ${LINUX ? 'claude-code,codex' : 'claude,codex'}   (쉼표로 여러 개)`);
  console.log('ChatGPT 사용자는 Codex(ChatGPT 계정으로 로그인)에 연결하세요. ChatGPT 채팅 앱은 PC 안의 도구를 직접 연결하지 못합니다.');
  process.exit(0);
}

const previous = want.length ? previousInstallDirs() : [];
if (!want.length) {
  console.log('연결할 AI 앱을 찾지 못했습니다. 앱을 설치한 뒤 다시 실행하세요:  ' + self + ' --auto');
} else {
  for (const k of want) await APPS[k].connect();
}
console.log('AI 앱 연결 결과:');
for (const r of results) console.log('  ' + r);
if (results.some((r) => r.startsWith('✓ Claude Desktop'))) console.log('  → Claude Desktop을 다시 켜면 UWIN-MCP가 보입니다.');
if (results.some((r) => /Codex|Gemini|LM Studio/.test(r) && r.startsWith('✓'))) console.log('  → 연결한 앱이 켜져 있었다면 다시 시작해야 반영됩니다.');
console.log(`  수동 연결 값 — command: ${NODE} / args: ${serverPath}`);
for (const d of previous) {
  console.log(`  ※ 예전 설치 폴더가 연결돼 있었습니다: ${d}`);
  console.log(`    거기서 직접 만든 파일(automation/lib·automation의 내 업무 파일, .claude/skills/<업무>)이 있으면 ${path.join(ROOT, 'custom')}·${path.join(ROOT, '.claude', 'skills')}로 옮기세요. 옮긴 뒤 예전 폴더는 지워도 됩니다.`);
}
// 설치 파일이 마지막 줄을 고를 수 있게: 연결 못 한 앱이 있으면 2
process.exitCode = results.some((r) => r.startsWith('✗')) ? 2 : 0;
