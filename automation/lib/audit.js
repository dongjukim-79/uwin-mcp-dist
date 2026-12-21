// ─────────────────────────────────────────────────────────────
//  감사 로그 (보안 3차 K4) — 누가·언제·어떤 도구로·무엇을·결과
//
//  - 위치: <데이터 폴더>/logs/audit-YYYY-MM.jsonl (JSON Lines, 월별 파일, 0600)
//  - 추가만 한다(수정·삭제 API 없음). 레코드마다 직전 레코드의 해시(prev)와 자기 해시(hash)를
//    이어 붙여, 중간 레코드를 고치거나 지우면 verifyAudit()가 끊긴 지점을 찾는다.
//  - 값 최소화: 도구 인자는 허용목록 필드만(품의번호·부서코드·rowId 등), 토큰은 "있음" 여부만,
//    화면에서 읽은 내용·참석자·금액 산출내역은 남기지 않는다. 결과 요약은 쓰기 도구의 첫 줄만.
//  - 보관: 12개월 지난 월별 파일은 기동 시 정리 (보안 3차 E 10-4 — PC 로컬 로그 1년)
// ─────────────────────────────────────────────────────────────
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { PATHS, ensureDir } from './paths.js';

const RETAIN_MONTHS = 12;
const ARG_ALLOW = ['gwanliNo', 'deptCode', 'dept', 'rowId', 'type', 'mode', 'action', 'filter', 'from', 'to'];

let seq = 0;
let lastHash = null;
let pruned = false;

function fileFor(date = new Date()) {
  const ym = date.toISOString().slice(0, 7);
  return path.join(PATHS.logs, `audit-${ym}.jsonl`);
}

function readLastHash(file) {
  try {
    const lines = fs.readFileSync(file, 'utf8').trimEnd().split('\n');
    const last = JSON.parse(lines[lines.length - 1]);
    return { hash: last.hash || null, seq: last.seq || 0 };
  } catch {
    return { hash: null, seq: 0 };
  }
}

function prune() {
  if (pruned) return;
  pruned = true;
  try {
    const cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - RETAIN_MONTHS);
    const keepFrom = cutoff.toISOString().slice(0, 7);
    for (const f of fs.readdirSync(PATHS.logs)) {
      const m = /^audit-(\d{4}-\d{2})\.jsonl$/.exec(f);
      if (m && m[1] < keepFrom) fs.rmSync(path.join(PATHS.logs, f), { force: true });
    }
  } catch {}
}

/** 도구 인자에서 남겨도 되는 필드만 추린다 */
export function summarizeArgs(args = {}) {
  const out = {};
  for (const k of ARG_ALLOW) if (args[k] != null && args[k] !== '') out[k] = String(args[k]).slice(0, 40);
  if (args.token) out.token = 'present';
  if (args.matchText) out.matchTextLength = String(args.matchText).length;
  if (Array.isArray(args.lines)) out.lineCount = args.lines.length;
  if (typeof args.amount === 'number') out.amount = args.amount;
  return out;
}

/**
 * 감사 레코드 1건 추가. 로그 실패가 업무를 막지 않도록 예외는 삼킨다(stderr에만 알림).
 * @param {object} rec {tool, category, mode, client, session, args, ok, summary, error, ms}
 */
export function audit(rec) {
  try {
    ensureDir(PATHS.logs);
    prune();
    const file = fileFor();
    if (lastHash === null) ({ hash: lastHash, seq } = readLastHash(file));
    const body = {
      ts: new Date().toISOString(),
      seq: ++seq,
      host: os.hostname(),
      osUser: os.userInfo().username,
      ...rec,
      prev: lastHash,
    };
    const hash = crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');
    fs.appendFileSync(file, JSON.stringify({ ...body, hash }) + '\n', { mode: 0o600 });
    try { fs.chmodSync(file, 0o600); } catch {}
    lastHash = hash;
  } catch (e) {
    console.error(`[audit] 기록 실패 — ${e.message}`);
  }
}

/** 해시 체인 검증: 끊긴 레코드 번호 목록을 돌려준다 (빈 배열이면 무결) */
export function verifyAudit(file) {
  const broken = [];
  let prev = null;
  const lines = fs.readFileSync(file, 'utf8').trimEnd().split('\n').filter(Boolean);
  lines.forEach((line, i) => {
    const { hash, ...body } = JSON.parse(line);
    const calc = crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');
    if (calc !== hash || (i > 0 && body.prev !== prev)) broken.push(body.seq ?? i + 1);
    prev = hash;
  });
  return broken;
}
