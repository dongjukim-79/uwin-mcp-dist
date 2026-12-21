// ─────────────────────────────────────────────────────────────
//  로컬 설정 (부서별 이니셜라이즈) — <데이터 폴더>/config.json (lib/paths.js, 설치 폴더 밖)
//  다른 부서 직원이 코드 수정 없이 쓰도록 부서 의존값을 설정으로 뺀다.
//   - receiveDept: 발의부서 → 수신부서(교학행정팀 등) 규칙
//   - aliases: 자주 쓰는 품의 별칭 → 품의번호 (재사용용)
//   - identities: 겸직 신분 표시명 (선택)
// ─────────────────────────────────────────────────────────────
import fs from 'node:fs';
import { PATHS, DATA_ROOT, ensureDir } from './paths.js';

const CONFIG_PATH = PATHS.config;

const DEFAULTS = {
  // 백지 원칙: 개인·부서 데이터를 코드에 기본값으로 두지 않는다 (첫 사용 시 안내에 따라 채움)
  receiveDept: {},
  aliases: {},
  identities: {}, // 겸직 표시명 보조: { "부서코드": { name: "표시명" } }
};

export function loadConfig() {
  try {
    return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveConfig(patch) {
  const merged = { ...loadConfig(), ...patch };
  ensureDir(DATA_ROOT);
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(merged, null, 2), { mode: 0o600 });
  return merged;
}
