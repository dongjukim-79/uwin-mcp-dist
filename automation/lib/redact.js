// ─────────────────────────────────────────────────────────────
//  개인정보 마스킹 규칙 (공용) — MCP 서버 응답과 정찰 도구 덤프가 같은 규칙을 쓴다
//
//  쓰는 곳이 둘이라 강도가 다르다.
//   1) Claude로 넘어가는 경계(MCP 응답·CLI 출력): redactText — 주민·외국인등록번호, 카드번호, 전화, 이메일 모두 가림
//   2) 정찰 덤프(데이터 폴더에 저장): 이름·사번·전화번호는 업무에 필요해 수집한다(2026-09-22 사용자 결정).
//      주민·외국인등록번호·생년월일·계좌 칸만 값을 아예 읽지 않고(isIdNumberField), 글 속 번호는 redactIdNumbers로 가린다.
//
//  오탐 방지 원칙: 품의번호(2026B012345)·금액(10,000)·계정코드(4223-01)·날짜(20260922)는 건드리지 않는다.
//  마스킹은 위험을 줄일 뿐 모든 개인정보를 걸러 내지는 못한다.
// ─────────────────────────────────────────────────────────────

// 주민번호 앞 6자리 = 유효한 생년월일, 뒤 첫 자리 = 성별·세기(1~8)
const RRN_FRONT = String.raw`\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])`;
const SEP = String.raw`[\s.\-]?`; // 없음·공백·점·하이픈

export const REDACT_RULES = [
  // 주민·외국인등록번호: 900101-1234567 / 9001011234567 / 900101 1234567
  [new RegExp(String.raw`(?<!\d)${RRN_FRONT}\s?-?\s?[1-8]\d{6}(?!\d)`, 'g'), '[주민·외국인등록번호 비공개]', 'id'],
  // 뒷자리가 이미 가려진 형태: 900101-1****** / 900101-*******
  [new RegExp(String.raw`(?<!\d)${RRN_FRONT}\s?-\s?(?:[1-8]\*{6}|\*{7})`, 'g'), '[주민·외국인등록번호 비공개]', 'id'],
  // 앞자리만 남은 경우는 문맥으로만 잡는다(생년월일 6자리 단독은 날짜와 구분 불가)
  [new RegExp(String.raw`((?:주민(?:등록)?번호|생년월일|주민번호)\s*[:：]?\s*)${RRN_FRONT}`, 'g'), '$1[비공개]', 'id'],
  // 카드번호: 4자리 4묶음 (하이픈·공백)
  [/(?<!\d)\d{4}[\s-]\d{4}[\s-]\d{4}[\s-]\d{4}(?!\d)/g, '[카드번호 비공개]', 'id'],
  // 휴대폰: 010-1234-5678 / 01012345678 / 010 1234 5678 / 010.1234.5678
  [new RegExp(String.raw`(?<!\d)01[016789]${SEP}\d{3,4}${SEP}\d{4}(?!\d)`, 'g'), '[전화번호 비공개]', 'contact'],
  // 일반전화: 052-000-0000 / 02 123 4567 (구분자 필수 — 붙은 숫자는 금액·코드와 구분 불가)
  [/(?<!\d)0(?:2|[3-6][1-5]|70)[\s.\-]\d{3,4}[\s.\-]\d{4}(?!\d)/g, '[전화번호 비공개]', 'contact'],
  // 이메일 (길이 한정 — 긴 문자열에서 정규식이 수 초씩 도는 문제 방지, 보안 3차 K7)
  [/[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,8}\.[A-Za-z]{2,24}/g, '[이메일 비공개]', 'contact'],
];

/** Claude로 넘어가는 글: 모든 패턴(주민·카드·전화·이메일)을 가린다 */
export function redactText(text) {
  let t = String(text ?? '');
  for (const [re, to] of REDACT_RULES) t = t.replace(re, to);
  return t;
}

/** 정찰 덤프용: 주민·외국인등록번호·카드번호만 가린다(이름·사번·전화는 유지) */
export function redactIdNumbers(text) {
  let t = String(text ?? '');
  for (const [re, to, kind] of REDACT_RULES) if (kind === 'id') t = t.replace(re, to);
  return t;
}

// 값을 아예 읽지 않는 칸 — 주민·외국인등록번호, 생년월일, 계좌
const ID_FIELD_ID = /jumin|resident|rrn|birth|saengnyeon|gyejwa|bank_?acc/i;
const ID_FIELD_LABEL = /주민|외국인등록|생년월일|계좌/;

/** 주민번호 등 식별번호 칸이면 true — 정찰 덤프에서 값을 수집하지 않는다 */
export function isIdNumberField({ id = '', name = '', label = '' } = {}) {
  return [id, name].some((v) => v && ID_FIELD_ID.test(String(v))) || ID_FIELD_LABEL.test(label || '');
}

/**
 * 정찰 인벤토리의 필드 목록 정리: 식별번호 칸은 값·옵션을 버리고, 나머지 값 속 식별번호는 가린다.
 * 이름·사번·전화번호는 그대로 둔다.
 * @param fields [{id, name?, label?, value?, options?}]
 */
export function scrubFields(fields = []) {
  return fields.map((f) => {
    if (isIdNumberField(f)) {
      const { value, options, ...rest } = f;
      return { ...rest, value: value ? '(식별번호 — 수집 안 함)' : undefined, options: options ? '(식별번호 — 수집 안 함)' : undefined };
    }
    return {
      ...f,
      value: f.value != null ? redactIdNumbers(f.value) : f.value,
      options: Array.isArray(f.options)
        ? f.options.map((o) => (typeof o === 'string' ? redactIdNumbers(o) : { ...o, t: redactIdNumbers(o.t), v: redactIdNumbers(o.v) }))
        : f.options,
    };
  });
}

// ── CLI 출력 경계 (A) ───────────────────────────────────────
// Claude Code가 CLI를 실행하면 stdout·stderr가 그대로 Claude로 간다 → MCP 서버와 같은 기준으로 가린다.
// 마스킹이 필요 없는 환경에서만 UWIN_MCP_DATA_PROFILE=onprem 으로 끈다(MCP 서버와 같은 스위치).
export const CLI_REDACT = (process.env.UWIN_MCP_DATA_PROFILE || process.env.UWIN_DATA_PROFILE || 'external').toLowerCase() !== 'onprem';

/** CLI가 화면에 찍는 글 */
export function redactForOutput(text) {
  return CLI_REDACT ? redactText(text) : String(text ?? '');
}
