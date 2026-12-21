// ─────────────────────────────────────────────────────────────
//  중앙 속도 제한기 (ADR-0004: 사람보다 빠르지 않게)
//  - launch()의 page 훅에서 Playwright Page/Locator 프로토타입을 1회 패치
//    → CLI·MCP·스캐너 등 모든 흐름이 호출부 수정 없이 통과한다.
//  - 옵트아웃 없음 — 정책 수치를 코드로 강제한다.
// ─────────────────────────────────────────────────────────────

// 정책 수치 (근거·개정 절차는 docs/adr/0004-human-pace-rate-policy.md)
export const RATE = {
  actionGapMs: 2000, // 클릭·화면 이동 간 최소 간격 — 대외 공표 기준 "클릭 간 2초"
  inputGapMs: 800,   // 필드 입력 간 최소 간격 — 사람이 필드를 옮겨 다니는 속도
  actionsPerHour: 1000, // 시간당 클릭·화면 이동 상한 — 폭주 루프 방지
};

import { AsyncLocalStorage } from 'node:async_hooks';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Page·Locator 메서드는 내부에서 Frame 메서드를 다시 부른다 — 바깥 호출에서 이미 관문을 지났으면 안쪽은 건너뛴다(이중 대기 방지)
const inGate = new AsyncLocalStorage();

const state = {
  lastAt: 0,        // 마지막 액션 예약 시각 (입력·클릭 공용 시계)
  actionTimes: [],  // 최근 1시간의 클릭·이동 시각 (시간당 상한용)
};

/** 액션 직전 호출되는 관문. kind: 'action'(클릭·이동) | 'input'(타이핑·필드) */
async function gate(kind) {
  // 시간당 상한 — 넘으면 가장 오래된 기록이 창을 벗어날 때까지 대기
  if (kind === 'action') {
    const cutoff = Date.now() - 3600_000;
    state.actionTimes = state.actionTimes.filter((t) => t > cutoff);
    if (state.actionTimes.length >= RATE.actionsPerHour) {
      const waitMs = state.actionTimes[0] + 3600_000 - Date.now();
      console.error(`[throttle] 시간당 상한(${RATE.actionsPerHour}회) 도달 — ${Math.ceil(waitMs / 1000)}초 대기`);
      await sleep(waitMs);
    }
  }
  const gap = kind === 'input' ? RATE.inputGapMs : RATE.actionGapMs;
  const at = Math.max(Date.now(), state.lastAt + gap);
  state.lastAt = at; // 대기 전에 예약 — 동시 호출도 순서대로 벌어진다
  if (kind === 'action') state.actionTimes.push(at);
  const wait = at - Date.now();
  if (wait > 0) await sleep(wait);
}

/** 관문을 직접 거친다 — Playwright 메서드를 거치지 않고 화면을 조작하는 호출자(UWIN-AI(d) 앱 실행기)가
 *  같은 시계·같은 시간당 상한을 쓰게 한다. kind: 'action' | 'input' (그 밖의 값은 기다리지 않음) */
export async function throttleGate(kind) {
  if (kind === 'action' || kind === 'input') await gate(kind);
}

// 클릭·화면 이동으로 서버 요청을 유발하는 메서드 / 필드 입력 메서드
const ACTION_METHODS = ['goto', 'click', 'dblclick', 'check', 'uncheck', 'setChecked', 'selectOption', 'tap'];
const INPUT_METHODS = ['fill', 'type', 'press', 'pressSequentially'];

function patch(proto, method, kind) {
  const orig = proto[method];
  if (typeof orig !== 'function' || orig.__uwinThrottled) return;
  const wrapped = async function (...args) {
    if (inGate.getStore()) return orig.apply(this, args);
    await gate(kind);
    return inGate.run(true, () => orig.apply(this, args));
  };
  wrapped.__uwinThrottled = true;
  proto[method] = wrapped;
}

let installed = false;

// 키보드 직접 입력 (page.keyboard.type 등 — 셀 편집기처럼 로케이터 없이 치는 곳)
const KEYBOARD_METHODS = ['type', 'press', 'insertText'];

/** Page·Frame·Locator·Keyboard 프로토타입에 관문을 설치한다 (프로세스당 1회, 멱등).
 *  Frame도 패치한다 — iframe·모달 안에서 frame.click()·frame.selectOption()을 직접 부르는 흐름이 관문을 비켜 가지 않게(2026-12-10).
 *  page.evaluate()로 DOM을 직접 누르는 곳은 가로챌 수 없으니 호출부에서 throttleGate('action')를 부른다. */
export function installThrottle(page) {
  if (installed) return;
  installed = true;
  const protos = [Object.getPrototypeOf(page), Object.getPrototypeOf(page.mainFrame()), Object.getPrototypeOf(page.locator('body'))];
  for (const proto of protos) {
    for (const m of ACTION_METHODS) patch(proto, m, 'action');
    for (const m of INPUT_METHODS) patch(proto, m, 'input');
  }
  const kb = page.keyboard && Object.getPrototypeOf(page.keyboard);
  if (kb) for (const m of KEYBOARD_METHODS) patch(kb, m, 'input');
}
