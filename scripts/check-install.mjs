// 설치 확인 — 설치 파일이 마지막에 부른다. UWIN에는 접속하지 않는다.
//   ① MCP 서버가 뜨고 도구 목록을 돌려주는지  ② 자동화 브라우저(Chromium)가 실제로 켜지는지
// 실패하면 종료 코드 1과 고칠 방법을 보여 준다.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let bad = 0;

function serverCheck() {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(ROOT, 'mcp', 'server.js')], { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
    let buf = ''; let err = ''; let done = false;
    const finish = (r) => { if (done) return; done = true; try { p.kill(); } catch { /* */ } resolve(r); };
    p.stderr.on('data', (d) => { err += d; });
    p.stdout.on('data', (d) => {
      buf += d;
      for (const line of buf.split('\n')) {
        try { const m = JSON.parse(line); if (m.id === 2) finish({ ok: true, count: m.result.tools.length }); } catch { /* 미완성 줄 */ }
      }
    });
    p.on('exit', () => finish({ ok: false, err }));
    const w = (o) => p.stdin.write(JSON.stringify(o) + '\n');
    w({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'install-check', version: '1' } } });
    setTimeout(() => { w({ jsonrpc: '2.0', method: 'notifications/initialized' }); w({ jsonrpc: '2.0', id: 2, method: 'tools/list' }); }, 800);
    setTimeout(() => finish({ ok: false, err: err || '응답 없음(20초)' }), 20000);
  });
}

const s = await serverCheck();
if (s.ok) console.log(`  ✓ UWIN MCP 서버 응답 — 도구 ${s.count}종`);
else { bad += 1; console.log(`  ✗ UWIN MCP 서버가 응답하지 않음 — ${String(s.err).trim().split('\n').slice(-2).join(' ')}`); }

try {
  const { chromium } = await import('playwright');
  const b = await chromium.launch({ headless: true });
  await b.close();
  console.log('  ✓ 자동화 브라우저(Chromium) 실행');
} catch (e) {
  bad += 1;
  console.log(`  ✗ 자동화 브라우저가 켜지지 않음 — ${String(e.message).split('\n')[0].slice(0, 160)}`);
  if (process.platform === 'linux') console.log('    리눅스는 브라우저용 시스템 라이브러리가 필요합니다. 관리자 권한으로 한 번 실행하세요:  sudo npx playwright install-deps chromium');
  else console.log('    설치 파일을 다시 실행하거나:  npx playwright install chromium');
}
process.exit(bad ? 1 : 0);
