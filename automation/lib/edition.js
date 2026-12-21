// ─────────────────────────────────────────────────────────────
//  판 구분 — 배포판(공유판)인지 내가 쓰는 판인지
//  배포판은 빌드(scripts/build-blank.sh)가 설치 폴더 맨 위에 build-info.json을 넣는다. 그 파일이 있으면 배포판.
//  배포판에서는 공유판에서 뺀 기능(공문 본문 읽기·일일점검·경조사)을 CLI·환경변수로도 켜지 못하게 막는다.
// ─────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const IS_DIST = fs.existsSync(path.join(ROOT, 'build-info.json'));
export const DIST_REMOVED_NOTE = '이 기능은 공유판(배포판)에서 뺐습니다 — 열람이력·즉시 반영 등 되돌리기 어려운 동작이 있어 내가 쓰는 판에서만 씁니다.';
