// ─────────────────────────────────────────────────────────────
//  법정공휴일 조회 — 한국천문연구원 특일 정보 (data.go.kr, getRestDeInfo)
//
//  - 인증키는 저장소가 아니라 데이터 폴더 설정(config.json의 holidayApi.serviceKey)에만 둔다.
//    없으면 조회하지 않고 캐시만 쓴다(오프라인·키 미설정도 동작하도록).
//  - 월 단위로 조회해 <데이터 폴더>/holidays/YYYY-MM.json에 캐시한다.
//    지난 달은 영구 캐시, 이번 달 이후는 7일 지나면 갱신.
//  - 보내는 값은 연·월뿐 — 개인·업무 데이터는 외부로 나가지 않는다.
// ─────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';
import { PATHS, ensureDir } from './paths.js';
import { loadConfig } from './config.js';

const ENDPOINT_DEFAULT = 'https://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService';
const FRESH_MS = 7 * 24 * 3600_000;
const cacheDir = () => path.join(PATHS.root, 'holidays');
const cacheFile = (ym) => path.join(cacheDir(), `${ym}.json`);

function readCache(ym) {
  try { return JSON.parse(fs.readFileSync(cacheFile(ym), 'utf8')); } catch { return null; }
}

function writeCache(ym, days) {
  try {
    ensureDir(cacheDir());
    fs.writeFileSync(cacheFile(ym), JSON.stringify({ ym, at: new Date().toISOString(), days }, null, 1), { mode: 0o600 });
  } catch {}
}

function parseItems(xml) {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => {
    const tag = (t) => (m[1].match(new RegExp(`<${t}>([^<]*)</${t}>`)) || [])[1] || '';
    return { date: tag('locdate'), name: tag('dateName'), isHoliday: tag('isHoliday') === 'Y' };
  }).filter((x) => x.isHoliday);
}

/**
 * 해당 월(YYYY-MM)의 법정공휴일 목록. [{date:'20260924', name:'추석'}]
 * 네트워크·키 문제가 있으면 캐시를 쓰고, 캐시도 없으면 빈 배열 + stale 표시.
 */
export async function getHolidays(ym, { force = false } = {}) {
  const [y, m] = ym.split('-');
  const cached = readCache(ym);
  const thisMonth = new Date().toISOString().slice(0, 7);
  const cacheGoodEnough = cached && !force
    && (ym < thisMonth || Date.now() - Date.parse(cached.at) < FRESH_MS);
  if (cacheGoodEnough) return { days: cached.days, source: 'cache' };

  const cfg = loadConfig().holidayApi || {};
  if (!cfg.serviceKey) {
    return { days: cached?.days || [], source: cached ? 'cache(키 없음)' : 'none',
      warning: '공휴일 API 키가 설정에 없습니다 — config.json의 holidayApi.serviceKey' };
  }
  const url = `${cfg.endpoint || ENDPOINT_DEFAULT}/getRestDeInfo`
    + `?serviceKey=${encodeURIComponent(cfg.serviceKey)}&solYear=${y}&solMonth=${m}&numOfRows=50`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    if (/<returnAuthMsg>|SERVICE_KEY/i.test(xml)) throw new Error('인증키 오류');
    const days = parseItems(xml).map(({ date, name }) => ({ date, name }));
    writeCache(ym, days);
    return { days, source: 'api' };
  } catch (e) {
    return { days: cached?.days || [], source: cached ? 'cache(조회 실패)' : 'none',
      warning: `공휴일 조회 실패(${e.message}) — ${cached ? '캐시 사용' : '공휴일 판단 불가'}` };
  }
}

/** YYYYMMDD가 법정공휴일이면 이름, 아니면 null */
export async function holidayName(ymd, opts) {
  const { days, warning } = await getHolidays(`${ymd.slice(0, 4)}-${ymd.slice(4, 6)}`, opts);
  const hit = days.find((d) => d.date === ymd);
  return { name: hit ? hit.name : null, warning };
}

/** YYYYMMDD가 토·일이면 '토요일'/'일요일' */
export function weekendName(ymd) {
  const d = new Date(`${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}T00:00:00`);
  return ['일요일', null, null, null, null, null, '토요일'][d.getDay()] || null;
}
