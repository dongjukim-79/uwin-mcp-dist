// 그룹웨어(gw.ulsan.ac.kr) 조회 — 메일 목록·메일 본문·부서수신함(공문)·공람 문서함. 읽기 전용.
// [확정: 2026-11-20 L3] 목록 API만 쓴다(화면의 목록 페이지가 부르는 것과 같은 XML POST).
//   - 문서는 열지 않는다 — 열면 열람일시·공람 확인이 바뀔 수 있고, 뷰어는 "열람 권한 없음"이었다(11-21 정찰).
//   - 메일 본문(readMail)만 연다 [확정: 2026-11-21]: GET MailRead만으로 서버가 읽음 처리한다.
//     원래 안 읽은 메일은 MailSetReadChange(ISREAD=TRUE — 값이 뒤집혀 있음)로 되돌린다.
//   - 공문 본문·첨부는 기록물등록대장(readRecord)에서만 받는다 [확정: 2026-11-21]:
//     뷰어 팝업(ezViewEndWHWP)을 열어야 서버가 기록물 열람이력을 남긴다. 원본 직접 받기(DownloadAttach)는 이력이 없으므로
//     반드시 뷰어를 먼저 열고, 열람이력 건수가 늘었는지 확인한 뒤에만 받는다(감사 기록을 건너뛰지 않는다).
//     교내 발신 메일은 열람 시 수신확인(보낸 사람이 보는 기록)이 남고 되돌릴 수 없다 — 안 읽은 교내 메일은 confirmReceipt 없이는 열지 않는다.
//   - 목록 화면(AprDocList)을 띄우지 않는다 — 첫 행을 자동 선택해 문서 정보를 부른다.
//   - 전자결재의 결재·접수·공람확인·상신 조작은 없다(ADR-0006).
// 부서는 그룹웨어의 현재 부서(사용자정보 [4])로 고정된다. 요청 부서와 다르면 멈춘다(겸직 전환은 사람).
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { launch, ensureGroupware, GW_BASE, emitResult, failExit } from './uwin.js';
import { throttleGate } from './throttle.js';
import { PATHS, ensureDir } from './paths.js';

const noop = () => {};

// 전자결재 문서함 listType
export const BOXES = {
  부서수신함: { listType: '4', api: '/ezApprovalG/aspx/getReceivedDocList' },
  공람할문서: { listType: '99', api: '/ezApprovalG/aspx/getaprdoclist' },
  공람한문서: { listType: '10', api: '/ezApprovalG/aspx/getaprdoclist' },
};

// ── 순수 함수 (테스트 대상) ──────────────────────────────────
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export function decode(s) {
  return String(s ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => {
      if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
      return ENT[e.toLowerCase()] ?? m;
    })
    .trim();
}
const tag = (xml, name) => { const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml); return m ? decode(m[1]) : ''; };
const xmlEsc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

/** 전자결재 목록 XML(DOCLIST) → {total, columns, rows}. 각 행은 COLNAME → 표시값, docId(DATA1). */
export function parseAprList(xml) {
  const total = Number(tag(xml, 'TOTALCNT')) || 0;
  const columns = [...xml.matchAll(/<HEADER>([\s\S]*?)<\/HEADER>/g)].map((m) => ({ name: tag(m[1], 'NAME'), col: tag(m[1], 'COLNAME') }));
  const rows = [...xml.matchAll(/<ROW>([\s\S]*?)<\/ROW>/g)].map((m) => {
    const cells = [...m[1].matchAll(/<CELL>([\s\S]*?)<\/CELL>/g)].map((c) => c[1]);
    const row = { docId: tag(cells[0] || '', 'DATA1') };
    columns.forEach((h, i) => {
      const cell = cells[i] || '';
      if (/^(HASATTACHYN|ISPUBLIC|HASOPINIONYN)$/.test(h.col)) row[h.col] = tag(cell, h.col) === 'Y';
      else row[h.col] = tag(cell, 'VALUE');
    });
    return row;
  });
  return { total, columns, rows };
}

/** 메일 목록 XML(maillist) → [{id, sender, senderEmail, subject, received, read, attach, important}] */
export function parseMailList(xml) {
  return [...xml.matchAll(/<response>([\s\S]*?)<\/response>/g)].map((m) => {
    const r = m[1];
    return {
      id: tag(r, 'href'),
      sender: tag(r, 'sender'),
      senderEmail: tag(r, 'senderemail') || tag(r, 'fromemail'),
      subject: tag(r, 'title') || tag(r, 'subject') || '(제목 없음)',
      received: tag(r, 'receivedt'),
      read: tag(r, 'read') === '1',
      attach: !['', '0'].includes(tag(r, 'attach')),
      important: tag(r, 'importance') === '2',
    };
  });
}

/** 메일 폴더 트리(<node caption fullcaption href>) → [{name, kind, id}] */
export function parseMailFolders(html) {
  return [...html.matchAll(/<node\b[^>]*>/g)].map((m) => {
    const a = (k) => decode((new RegExp(`\\b${k}="([^"]*)"`).exec(m[0]) || [])[1] || '');
    return { name: a('caption').replace(/\(\d+\)$/, ''), kind: a('fullcaption'), id: a('href') };
  }).filter((f) => f.id && f.name && f.name !== 'undefined');
}

/** 목록 화면 HTML의 arr_listuserinfo → {userId, deptId, deptName, susinManager} */
export function parseListUserInfo(html) {
  const v = {};
  for (const m of html.matchAll(/arr_listuserinfo\[(\d+)\]\s*=\s*"([^"]*)"/g)) v[m[1]] = m[2];
  if (!v[1] || !v[4]) return null;
  return { userId: v[1], deptId: v[4], deptName: v[5] || '', susinManager: ['YES', 'Y'].includes(v[10]) };
}

/** MailRead 화면 HTML → {gUrl, token, readCountCheck} */
export function parseMailReadPage(html) {
  const gUrl = (/var g_url = "([^"]+)"/.exec(html) || [])[1];
  const token = (/name="__RequestVerificationToken" type="hidden" value="([^"]+)"/.exec(html) || [])[1];
  if (!gUrl || !token) return null;
  return { gUrl, token, readCountCheck: (/var ReadCountCheck = "([^"]*)"/.exec(html) || [])[1] === 'Y' };
}

/** MailReadContent 응답 → 본문 텍스트(#normalScreen 이하, 태그 제거·줄바꿈 보존) */
export function mailBodyText(html) {
  const s = String(html);
  const i = s.indexOf('id="normalScreen"');
  const part = i >= 0 ? s.slice(s.indexOf('>', i) + 1) : s;
  return decode(part
    .replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d|table)>/gi, '\n')
    .replace(/<\/t[dh]>/gi, '\t')
    .replace(/<[^>]+>/g, ''))
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ *\n[ \n]*/g, '\n')
    .trim();
}

export const isInternalSender = (email) => /@(\w+\.)*ulsan\.ac\.kr$/i.test(String(email || '').trim());

/** 기록물등록대장 목록 XML(API_GetRecordList) → {total, rows} */
export function parseRecordList(xml) {
  const total = Number(tag(xml, 'TOTALDOCCOUNT')) || 0;
  const cols = [...xml.matchAll(/<HEADER>([\s\S]*?)<\/HEADER>/g)].map((m) => tag(m[1], 'COLNAME'));
  const rows = [...xml.matchAll(/<ROW>([\s\S]*?)<\/ROW>/g)].map((m) => {
    const cells = [...m[1].matchAll(/<CELL>([\s\S]*?)<\/CELL>/g)].map((c) => c[1]);
    const v = Object.fromEntries(cols.map((c, i) => [c, tag(cells[i] || '', 'VALUE')]));
    const d = (n) => tag(cells[0] || '', `DATA${n}`);
    const att = cells[cols.indexOf('ATTACHFLAG')] || '';
    return {
      docId: d(1), bodyPath: d(2), formId: d(5), recNo: d(6), sepAttNo: d(8), secretUntil: d(14),
      title: v.DocTitle || d(17), registerType: v.RegisterType, registerDate: v.RegisterDate, docNo: v.DOCNO,
      formName: v.FORMNAME, cabinet: v.Title, drafter: v.DrafterName, receipt: v.ReceiptName, approver: v.AprMemberTitle,
      hasAttach: ['1', 'Y'].includes(tag(att, 'HASATTACHYN')),
    };
  });
  return { total, rows };
}

/** 기록물 목록 요청 본문 — 화면과 같은 형식. 제목 검색이 없으면 화면 기본(최근 1년) 기간을 쓴다 */
export function recordListBody({ companyId, userId, deptId }, { title = '', from = '', to = '', pageSize = 20, pageNo = 1 }) {
  const dt = (x, end) => (x ? `${x} ${end ? '23:59:59.999' : '00:00:00.001'}` : '');
  const t = (k, val) => (val ? `<${k}>${xmlEsc(val)}</${k}>` : `<${k}/>`);
  return `<PARAMETERS><COMPANYID>${companyId}</COMPANYID><PROCESSDEPTCODE>${deptId}</PROCESSDEPTCODE><USERID>${xmlEsc(userId)}</USERID><TRANSFLAG>0</TRANSFLAG><LISTFLAG>0</LISTFLAG>`
    + `<PAGESIZE>${pageSize}</PAGESIZE><PAGENO>${pageNo}</PAGENO><ORDERBY></ORDERBY><SECRET></SECRET>`
    + `<SEARCHPARAM><DEPTCODE>${deptId}</DEPTCODE>${t('TITLE', title)}<REGTYPE/>${t('SREGDATE', dt(from))}${t('EREGDATE', dt(to, true))}<CHARGER/><SC/><TRANSEXPIRE/><DRAFTER/><CABTITLE/></SEARCHPARAM><CABINETINFO/></PARAMETERS>`;
}

/** 문서 첨부 목록 XML(GetTotalAttachInfo) → [{name, path, size, kind}] */
export function parseAttachList(xml) {
  return [...xml.matchAll(/<ROW>([\s\S]*?)<\/ROW>/g)].map((m) => {
    const c0 = (/<CELL>([\s\S]*?)<\/CELL>/.exec(m[1]) || [])[1] || '';
    return { name: tag(c0, 'DATA5'), path: tag(c0, 'DATA1'), size: Number(tag(c0, 'DATA7')) || 0, kind: tag(c0, 'DATA4') };
  }).filter((a) => a.path && a.kind === 'file');
}

/** 기록물 열람이력 XML(API_GetRecReadHistory) → 행 수 */
export const countReadHistory = (xml) => (String(xml).match(/<ROW>/g) || []).length;

/** kordoc 마크다운(HTML 표 포함) → 읽기 쉬운 텍스트: 셀은 " | ", 빈 셀·빈 줄 제거 */
export function docMarkdownToText(md) {
  return decode(String(md)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/t[dh]>/gi, '\u241f')
    .replace(/<\/tr>/gi, '\n')
    .replace(/<[^>]+>/g, ''))
    .split('\n')
    .map((line) => line.split('\u241f').map((c) => c.trim()).filter(Boolean).join(' | ').trim())
    .filter(Boolean)
    .join('\n');
}

const safeName = (s) => String(s).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120) || 'file';

const ymd = (d) => d.toLocaleDateString('sv-SE');
export const padDept = (code) => String(code).replace(/\D/g, '').padStart(7, '0');

/** 목록 요청 본문 — 화면이 보내는 것과 같은 형식 */
export function aprListBody(box, { userId, deptId, susinManager }, { from, to, pageSize = 50, pageNum = 1 }) {
  const range = `<ROOT><TYPE>APRSTARTDATE;APRENDDATE;</TYPE><DATA><APRSTARTDATE>${from}</APRSTARTDATE><APRENDDATE>${to}</APRENDDATE></DATA></ROOT>`;
  if (box.api.endsWith('getReceivedDocList')) {
    return `<PARAMETER><pUserID>${xmlEsc(userId)}</pUserID><pDeptID>${deptId}</pDeptID><pSusinManagerFlag>${susinManager ? 'admin' : 'user'}</pSusinManagerFlag><pDocState>all</pDocState>`
      + `<pPageSize>${pageSize}</pPageSize><pPageNum>${pageNum}</pPageNum><orderCell></orderCell><orderOption></orderOption><SearchQuery>${xmlEsc(range)}</SearchQuery><ListTypeValue>${box.listType}</ListTypeValue><Keyword></Keyword></PARAMETER>`;
  }
  return `<PARAMETER><pListTypeName>${box.listType}</pListTypeName><pDocTypeName>000</pDocTypeName><pUserID>${xmlEsc(userId)}</pUserID><pUserDeptID>${deptId}</pUserDeptID>`
    + `<pPageSize>${pageSize}</pPageSize><pPageNum>${pageNum}</pPageNum><companyID>__COMPANY__</companyID><orderCell></orderCell><orderOption></orderOption><SearchQuery>${xmlEsc(range)}</SearchQuery><SubQuery></SubQuery></PARAMETER>`;
}

// ── 화면(네트워크) 함수 ──────────────────────────────────────
async function gwFetch(page, url, { body } = {}) {
  await throttleGate('action');
  const r = await page.evaluate(async ({ url, body }) => {
    const res = await fetch(url, body == null ? {} : { method: 'POST', headers: { 'Content-Type': 'application/xml;charset=UTF-8' }, body });
    return { status: res.status, url: res.url, text: await res.text() };
  }, { url, body });
  if (r.status !== 200 || !r.url.startsWith(GW_BASE)) throw new Error(`그룹웨어 응답 이상(${r.status}) — 세션이 끊겼을 수 있습니다`);
  return r.text;
}

async function openGw(env) {
  const { context, onLog = noop } = env;
  const page = await context.newPage();
  await ensureGroupware(page, { onLog });
  return page;
}

/** 그룹웨어 문서함 사용자 정보(화면 HTML을 받기만 하고 스크립트는 실행하지 않음) */
async function aprUserInfo(page) {
  const html = await gwFetch(page, '/ezApprovalG/Main/AprDocList?listType=4');
  const info = parseListUserInfo(html);
  if (!info) throw new Error('그룹웨어 전자결재 사용자 정보를 읽지 못함 — 전자결재 권한을 확인하세요');
  info.companyId = (/var\s+companyID\s*=\s*"(\d+)"/.exec(html) || [])[1] || '';
  return info;
}

/**
 * 전자결재 문서함 목록
 * @param opts {box: '부서수신함'|'공람할문서'|'공람한문서', deptCode?, from?, to?, limit?}
 */
export async function queryDocBox(env, { box = '부서수신함', deptCode, from, to, limit = 50 } = {}) {
  const spec = BOXES[box];
  if (!spec) throw new Error(`문서함 종류 오류: ${box} (${Object.keys(BOXES).join('|')})`);
  const now = new Date();
  to = to || ymd(now);
  from = from || ymd(new Date(now.getTime() - 30 * 864e5));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new Error('기간은 YYYY-MM-DD');
  const pageSize = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const page = await openGw(env);
  try {
    const info = await aprUserInfo(page);
    if (deptCode && padDept(deptCode) !== info.deptId) {
      throw new Error(`그룹웨어의 현재 부서(${info.deptId.replace(/^0+/, '')} ${info.deptName})가 요청 부서(${deptCode})와 다릅니다 — 그룹웨어에서 겸직 부서를 바꾼 뒤 다시 하세요`);
    }
    const body = aprListBody(spec, info, { from, to, pageSize }).replace('__COMPANY__', info.companyId);
    const xml = await gwFetch(page, spec.api, { body });
    const r = parseAprList(xml);
    return { box, dept: { code: info.deptId.replace(/^0+/, ''), name: info.deptName }, susinManager: info.susinManager, from, to, ...r };
  } finally { await page.close().catch(noop); }
}

/** 메일 폴더 이름/종류 → {f, folders} */
async function resolveMailFolder(page, folder) {
    const html = await gwFetch(page, '/ezemail/main/indexemail');
    let folders = parseMailFolders(html);
    if (!folders.length) { // 트리는 별도 XML로 올 수 있다 — 화면의 프레임 전체에서 다시 찾는다
      await page.goto(GW_BASE + '/ezemail/main/indexemail', { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(noop);
      for (let i = 0; i < 20 && !folders.length; i++) {
        await page.waitForTimeout(500);
        folders = parseMailFolders((await Promise.all(page.frames().map((f) => f.content().catch(() => '')))).join('\n'));
      }
    }
    const f = folders.find((x) => x.kind === folder || x.name === folder) || (folder === '받은 편지함' && folders.find((x) => x.kind === '_INBOX'));
    if (!f) throw new Error(`메일 폴더를 찾지 못함: ${folder} (있는 폴더: ${folders.map((x) => x.name).join(', ')})`);
    return { f, folders };
}

const mailListBody = (folderId, end) => `<DATA><FOLDERID>${xmlEsc(folderId)}</FOLDERID><SORTTYPE> ORDER BY "urn:schemas:httpmail:datereceived" DESC</SORTTYPE><CATEGORY></CATEGORY><KEYWORD></KEYWORD><TYPE></TYPE>`
      + `<START>0</START><END>${end}</END><VIEWSELECTINDEX>0</VIEWSELECTINDEX><ATTACH></ATTACH><STARTDATE></STARTDATE><ENDDATE></ENDDATE><VIEWPREVIEWINDEX>TWO</VIEWPREVIEWINDEX></DATA>`;
const listMail = async (page, folderId, n) => parseMailList(await gwFetch(page, '/ezEmail/Remote/GetMailList', { body: mailListBody(folderId, n - 1) }));

/**
 * 메일 목록 (열지 않음 — 읽음 표시 그대로)
 * @param opts {folder?: '받은 편지함'|폴더명|'_INBOX'…, limit?, unreadOnly?}
 */
export async function queryMail(env, { folder = '_INBOX', limit = 30, unreadOnly = false } = {}) {
  const page = await openGw(env);
  try {
    const { f, folders } = await resolveMailFolder(page, folder);
    let mails = await listMail(page, f.id, Math.min(Math.max(Number(limit) || 30, 1), 200));
    const unread = mails.filter((m) => !m.read).length;
    if (unreadOnly) mails = mails.filter((m) => !m.read);
    return { folder: f.name, folders: folders.map((x) => x.name), unreadInPage: unread, mails };
  } finally { await page.close().catch(noop); }
}

/**
 * 메일 본문 읽기 — 목록 최신순 index(1부터, gw_mail과 같은 순서) 한 통.
 * 열면 서버가 읽음 처리한다. keepUnread(기본 true)면 원래 안 읽은 메일을 안 읽음으로 되돌린다.
 * 안 읽은 교내 발신 메일은 수신확인이 남으므로 confirmReceipt 없이는 열지 않는다.
 * @param opts {folder?, index, subject? (목록이 바뀌었는지 확인용 제목 일부), keepUnread?, confirmReceipt?, maxChars?}
 */
export async function readMail(env, { folder = '_INBOX', index, subject, keepUnread = true, confirmReceipt = false, maxChars = 8000 } = {}) {
  const n = Number(index);
  if (!Number.isInteger(n) || n < 1 || n > 200) throw new Error('index는 1~200 (gw_mail 목록 번호)');
  const page = await openGw(env);
  try {
    const { f } = await resolveMailFolder(page, folder);
    const m = (await listMail(page, f.id, n))[n - 1];
    if (!m) throw new Error(`「${f.name}」에 ${n}번째 메일이 없습니다`);
    if (subject && !m.subject.includes(subject)) throw new Error(`${n}번째 메일 제목이 「${subject}」를 포함하지 않습니다(현재: ${m.subject}) — 목록이 바뀌었을 수 있으니 gw_mail로 다시 확인하세요`);
    const internal = isInternalSender(m.senderEmail);
    if (!m.read && internal && !confirmReceipt) {
      return { opened: false, needConfirmReceipt: true, folder: f.name, mail: m };
    }
    const html = await gwFetch(page, '/ezEmail/Main/MailRead?URL=' + encodeURIComponent(m.id)); // 이 시점에 서버가 읽음 처리
    const info = parseMailReadPage(html);
    let restored = null;
    const restore = async () => {
      if (!keepUnread || m.read || !info) return;
      const r = await gwFetch(page, '/ezEmail/Remote/MailSetReadChange', { body: `<DATA><ISREAD>TRUE</ISREAD><MESSAGEID>${xmlEsc(info.gUrl)}</MESSAGEID></DATA>` });
      restored = r.trim().startsWith('OK');
    };
    try {
      if (!info) throw new Error('메일 화면에서 메시지 정보를 읽지 못함 — 화면 구조가 바뀌었을 수 있습니다');
      await throttleGate('action');
      const content = await page.evaluate(async (form) => {
        const r = await fetch('/ezEmail/Main/MailReadContent', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form });
        return { status: r.status, text: await r.text() };
      }, new URLSearchParams({ iptURL: info.gUrl, iSecurity: '', filename: '', regData: '', shareid: '', __RequestVerificationToken: info.token }).toString());
      if (content.status !== 200) throw new Error(`메일 본문 응답 이상(${content.status})`);
      const text = mailBodyText(content.text);
      const limit = Math.min(Math.max(Number(maxChars) || 8000, 500), 30000);
      await restore();
      return { opened: true, folder: f.name, mail: m, receiptRecorded: info.readCountCheck && !m.read, restoredUnread: restored, truncated: text.length > limit, body: text.slice(0, limit) };
    } finally {
      if (restored === null) await restore().catch(noop);
    }
  } finally { await page.close().catch(noop); }
}

// ── 기록물등록대장 (공문 본문·첨부) ─────────────────────────
const recFetch = (page, api, body) => gwFetch(page, api, { body });

/**
 * 기록물등록대장 목록 (열지 않음 — 열람이력 없음)
 * @param opts {title?, from?, to?, limit?}  제목이 없으면 최근 1년
 */
export async function queryRecords(env, { title = '', from, to, limit = 20 } = {}) {
  const page = await openGw(env);
  try {
    const info = await aprUserInfo(page);
    if (!title && !from) { const now = new Date(); to = to || ymd(now); from = ymd(new Date(now.getTime() - 365 * 864e5)); }
    for (const x of [from, to]) if (x && !/^\d{4}-\d{2}-\d{2}$/.test(x)) throw new Error('기간은 YYYY-MM-DD');
    const pageSize = Math.min(Math.max(Number(limit) || 20, 1), 100);
    const xml = await recFetch(page, '/ezApprovalG/ezCabinetAspx/API_GetRecordList', recordListBody(info, { title, from, to, pageSize }));
    return { dept: { code: info.deptId.replace(/^0+/, ''), name: info.deptName }, title, from: from || '', to: to || '', ...parseRecordList(xml) };
  } finally { await page.close().catch(noop); }
}

/** kordoc 패키지 폴더 → CLI 진입 JS 경로 (package.json의 bin.kordoc) */
function kordocEntry(pkgDir) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
    const rel = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.kordoc;
    const entry = rel && path.join(pkgDir, rel);
    return entry && fs.existsSync(entry) ? entry : null;
  } catch { return null; }
}

/** 실행 방법 {cmd, pre} 또는 null.
 *  순서: 지정값(UWIN_KORDOC_BIN) → PATH → 실행 중인 node 옆. (node 옆에 오래된 kordoc이 남아 있으면 표·PDF 변환이 틀린다 — 2026-11-21)
 *  Windows: npm 전역 설치는 확장자 없는 sh 셔임·kordoc.cmd·kordoc.ps1을 만드는데, sh 셔임은 실행할 수 없고 .cmd는
 *  Node 20.12부터 셸 없이 execFile하면 EINVAL이다 → 셔임 옆 node_modules/kordoc의 JS 진입점을 현재 node로 직접 실행한다. */
export function findKordoc({ env = process.env, platform = process.platform, execPath = process.execPath, exists = fs.existsSync } = {}) {
  const win = platform === 'win32';
  const node = (js) => ({ cmd: execPath, pre: [js] });
  const set = env.UWIN_KORDOC_BIN;
  if (set) {
    if (/\.(c|m)?js$/i.test(set)) return exists(set) ? node(set) : null;
    if (win && /\.(cmd|bat|ps1)$/i.test(set)) { const e = kordocEntry(path.join(path.dirname(set), 'node_modules', 'kordoc')); return e ? node(e) : null; }
    if (exists(set)) return { cmd: set, pre: [] };
  }
  const dirs = [...String(env.PATH || '').split(path.delimiter).filter(Boolean), path.dirname(execPath)];
  for (const d of dirs) {
    if (win) {
      // npm 전역(%APPDATA%\npm): 셔임이 있는 폴더의 node_modules/kordoc
      if (!exists(path.join(d, 'kordoc.cmd')) && !exists(path.join(d, 'kordoc'))) continue;
      const e = kordocEntry(path.join(d, 'node_modules', 'kordoc'));
      if (e) return node(e);
    } else {
      const c = path.join(d, 'kordoc');
      try { fs.accessSync(c, fs.constants.X_OK); return { cmd: c, pre: [] }; } catch { /* 다음 */ }
    }
  }
  return null;
}

/** 로컬 변환(kordoc CLI) — 없거나 실패하면 null. 외부 전송 없음 */
function convertLocal(file) {
  const k = findKordoc();
  if (!k) return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile(k.cmd, [...k.pre, file], { timeout: 120000, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (err, stdout) => { const t = err ? '' : docMarkdownToText(stdout); resolve(t ? t : null); });
  });
}

async function download(context, url) {
  await throttleGate('action');
  const res = await context.request.get(GW_BASE + url, { timeout: 60000 });
  if (res.status() !== 200) throw new Error(`파일 받기 실패(${res.status()})`);
  return res.body();
}

/** 뷰어 팝업을 사람처럼 연다 — 서버가 열람이력을 남긴다. 웹한글 렌더링·쓰기성 POST는 막는다 */
async function openViewer(context, url) {
  const p = await context.newPage();
  await p.route('**/*', (route) => {
    const r = route.request();
    if (!r.url().startsWith(GW_BASE)) return route.abort(); // 웹한글 서버(렌더링)는 필요 없음
    if (r.method() === 'GET') return route.continue();
    const last = r.url().split('?')[0].split('/').pop();
    return /^(get|api_get|api_is|check)/i.test(last) ? route.continue() : route.abort();
  });
  try {
    await throttleGate('action');
    await p.goto(GW_BASE + url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await p.waitForTimeout(2000);
    const html = await p.content().catch(() => '');
    if (html.includes('열람 권한이 없습니다')) throw new Error('그룹웨어가 "열람 권한이 없습니다"로 막았습니다');
  } finally { await p.close().catch(noop); }
}

/**
 * 기록물 1건의 본문(HWP)·첨부를 받는다. 뷰어를 먼저 열어 열람이력을 남기고, 이력이 늘어난 것을 확인한 뒤에만 받는다.
 * @param opts {docId (목록의 문서ID), title (제목 일부 — 같은 문서인지 확인), attachments?: true, maxChars?}
 */
export async function readRecord(env, { docId, title, attachments = true, maxChars = 12000 } = {}) {
  if (!/^\d{20}$/.test(String(docId || ''))) throw new Error('docId는 기록물 목록의 20자리 문서ID');
  if (!title || String(title).trim().length < 2) throw new Error('title(제목 일부, 2자 이상)이 필요합니다 — 목록에서 고른 문서가 맞는지 확인용');
  const { context } = env;
  const page = await openGw(env);
  try {
    const info = await aprUserInfo(page);
    const list = parseRecordList(await recFetch(page, '/ezApprovalG/ezCabinetAspx/API_GetRecordList', recordListBody(info, { title: String(title).trim(), pageSize: 100 })));
    const rec = list.rows.find((r) => r.docId === docId);
    if (!rec) throw new Error(`기록물등록대장에서 제목 「${title}」로 찾은 ${list.rows.length}건 중 문서ID ${docId}가 없습니다 — gw_records로 다시 확인하세요`);
    if (rec.secretUntil && rec.secretUntil >= ymd(new Date())) throw new Error('보안결재 문서(비밀번호 확인 필요)는 자동으로 열지 않습니다 — 그룹웨어에서 직접 여세요');
    if (rec.sepAttNo !== '00' && rec.sepAttNo !== '99') throw new Error('분리 등록된 첨부 기록물은 지원하지 않습니다');
    const ext = /\.$/.test(rec.bodyPath) ? 'hwp' : '';
    const bodyPath = rec.bodyPath + ext;
    if (!/\.hwp$/i.test(bodyPath)) throw new Error(`HWP가 아닌 본문(${bodyPath.split('.').pop()})은 아직 지원하지 않습니다`);

    const histBody = `<PARAMETERS><DOCID>${docId}</DOCID><COMPANYID>${info.companyId}</COMPANYID><LANGTYPE>1</LANGTYPE></PARAMETERS>`;
    const before = countReadHistory(await recFetch(page, '/ezApprovalG/ezCabinetAspx/API_GetRecReadHistory', histBody));
    await openViewer(context, `/ezApprovalG/ezWebHWP/ezViewEndWHWP?DocID=${encodeURIComponent(docId)}&DocHref=${encodeURIComponent(bodyPath)}&formID=${encodeURIComponent(rec.formId)}&orgDocid=&PAGETYPE=POPUP`);
    const after = countReadHistory(await recFetch(page, '/ezApprovalG/ezCabinetAspx/API_GetRecReadHistory', histBody));
    if (after <= before) throw new Error('뷰어를 열었지만 열람이력이 기록되지 않아 본문을 받지 않았습니다(감사 기록 없이 받지 않음)');

    const dir = ensureDir(path.join(PATHS.gwdocs, docId));
    const save = (name, buf) => { const f = path.join(dir, safeName(name)); fs.writeFileSync(f, buf, { mode: 0o600 }); return f; };
    const limit = Math.min(Math.max(Number(maxChars) || 12000, 1000), 50000);
    const bodyFile = save(`${docId}.hwp`, await download(context, '/ezHome/Common/DownloadAttach?filepath=' + encodeURIComponent(bodyPath)));
    const bodyText = await convertLocal(bodyFile);
    const files = [];
    if (attachments && rec.hasAttach) {
      const list2 = parseAttachList(await recFetch(page, '/ezApprovalG/aspx/GetTotalAttachInfo', `<PARAMETER><DocID>${docId}</DocID><Mode>END</Mode></PARAMETER>`));
      for (const a of list2.slice(0, 10)) {
        if (a.size > 30 * 1024 * 1024) { files.push({ name: a.name, size: a.size, skipped: '30MB 초과' }); continue; }
        const buf = await download(context, '/ezHome/Common/DownloadAttach?filepath=' + encodeURIComponent(a.path));
        const f = save(a.name, buf);
        const text = /\.(hwpx?|pdf|docx|xlsx?)$/i.test(a.name) ? await convertLocal(f) : null;
        files.push({ name: a.name, size: buf.length, sizeMatches: !a.size || a.size === buf.length, file: f, text: text == null ? null : text.slice(0, limit), truncated: (text || '').length > limit });
      }
      if (list2.length > 10) files.push({ name: `외 ${list2.length - 10}개`, skipped: '10개 초과' });
    }
    return {
      record: { docId, title: rec.title, docNo: rec.docNo, registerType: rec.registerType, registerDate: rec.registerDate, formName: rec.formName, cabinet: rec.cabinet, drafter: rec.drafter, receipt: rec.receipt, approver: rec.approver },
      readHistory: { before, after }, dir, converter: Boolean(findKordoc()),
      body: { file: bodyFile, text: bodyText == null ? null : bodyText.slice(0, limit), truncated: (bodyText || '').length > limit },
      attachments: files,
    };
  } finally { await page.close().catch(noop); }
}

// ── CLI 러너 ─────────────────────────────────────────────────
async function run(name, fn) {
  const t0 = Date.now();
  const { browser, context, dialogs } = await launch({ dialogPolicy: 'dismiss' });
  try {
    const r = await fn({ context, dialogs });
    emitResult({ ok: true, ...r, ms: Date.now() - t0 });
    await browser.close();
    process.exit(0);
  } catch (error) {
    await failExit({ name, error, dialogs });
  } finally {
    await browser.close().catch(noop);
  }
}
export const runDocBox = (opts, { onLog = noop } = {}) => run('gw-docbox', (env) => queryDocBox({ ...env, onLog }, opts));
export const runMail = (opts, { onLog = noop } = {}) => run('gw-mail', (env) => queryMail({ ...env, onLog }, opts));
export const runRecords = (opts, { onLog = noop } = {}) => run('gw-records', (env) => queryRecords({ ...env, onLog }, opts));
export const runRecordRead = (opts, { onLog = noop } = {}) => run('gw-record-read', (env) => readRecord({ ...env, onLog }, opts));
export const runMailRead = (opts, { onLog = noop } = {}) => run('gw-mail-read', (env) => readMail({ ...env, onLog }, opts));
