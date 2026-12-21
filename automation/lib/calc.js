// 산출근거 계산식 → 금액 (eval 없이). 예: "+1000" "-1000" "2000*1+3000*2" "25,000원*2"
// 예전에는 Function(...)으로 계산했으나, 크롬 확장(MV3) 안에서는 eval이 막혀 늘 NaN이 됐다(2026-09-28 예산전용 dryRun).
// 결과는 예전(엄격 모드 JS로 계산)과 **똑같게** 한다 — 계획 검사기라 CLI와 확장에서 판단이 달라지면 안 된다:
//  - 쉼표·글자(원 등)는 버리고 숫자·+ - * / ( ) . 만 본다. 결과는 소수점 아래를 버린다(Math.trunc)
//  - 0으로 시작하는 숫자(07, 012.5)는 읽지 못함(엄격 모드 규칙), ++·--도 읽지 못함(증감 연산자), ** 는 거듭제곱
//  - 읽지 못하는 식은 NaN
export function calcValue(calc) {
  const s = String(calc ?? '').replace(/,/g, '').replace(/[^0-9+\-*/().]/g, '');
  if (!s) return NaN;
  // 낱말로 나누기 (JS처럼 가장 길게: ** ++ --)
  const toks = [];
  for (let i = 0; i < s.length;) {
    const two = s.slice(i, i + 2);
    if (two === '++' || two === '--') return NaN;
    if (two === '**') { toks.push('**'); i += 2; continue; }
    if ('+-*/()'.includes(s[i])) { toks.push(s[i]); i++; continue; }
    const m = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i));
    if (!m) return NaN;
    if (/^0\d/.test(m[0])) return NaN; // 07·012.5 — 엄격 모드에서 문법 오류
    toks.push(Number(m[0])); i += m[0].length;
  }
  let k = 0;
  const peek = () => toks[k];
  const fail = () => { throw new Error('식 오류'); };
  const primary = () => {
    const t = toks[k++];
    if (typeof t === 'number') return t;
    if (t === '(') { const v = expr(); if (toks[k++] !== ')') fail(); return v; }
    return fail();
  };
  const unary = () => { // + - 붙은 값 (거듭제곱은 여기서 받지 않음)
    const t = peek();
    if (t === '+') { k++; return +unary(); }
    if (t === '-') { k++; return -unary(); }
    return primary();
  };
  const power = () => { // a ** b (오른쪽부터), -2**2 처럼 부호 붙은 값 바로 뒤의 ** 는 JS 문법 오류
    if (peek() === '+' || peek() === '-') { const v = unary(); if (peek() === '**') fail(); return v; }
    const b = primary();
    if (peek() === '**') { k++; return b ** power(); }
    return b;
  };
  const term = () => {
    let v = power();
    for (;;) { const t = peek(); if (t === '*') { k++; v *= power(); } else if (t === '/') { k++; v /= power(); } else return v; }
  };
  const expr = () => {
    let v = term();
    for (;;) { const t = peek(); if (t === '+') { k++; v += term(); } else if (t === '-') { k++; v -= term(); } else return v; }
  };
  try {
    const v = expr();
    if (k !== toks.length) return NaN; // 남은 낱말이 있으면 읽지 못한 식
    return Math.trunc(v);
  } catch { return NaN; }
}
