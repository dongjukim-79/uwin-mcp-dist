# 결정적 도구 계층 + LLM은 판단만

LLM이 브라우저를 자유롭게 조종하는 방식(computer-use 류) 대신, 사람이 검증한 **결정적 Playwright 도구**(CLI + JSON: 로그인, 잔액 조회, 품의 작성)를 고정해 두고 LLM은 그 위에서 자연어 파싱·예산 매칭·되묻기 판단만 수행한다. 재무 입력의 재현성과 감사 가능성이 속도·유연성보다 중요하기 때문이다.

## Considered Options

- **LLM 자유 브라우징**: 새 화면에도 즉시 대응하지만 매 실행이 비결정적이라 재무 업무에 부적합. 기각.
- **내부 XHR 직접 호출**: WebForms postback 구조(ViewState·EventValidation)라 재현 비용이 UI 자동화보다 높다. 기각하되, 특정 조회가 JSON XHR로 확인되면 그 도구에 한해 재검토 가능.

## Consequences

- 도구는 Claude Code 스킬(1단계)과 웹앱 런처(2단계)가 같은 모듈을 공유하도록 독립 작성한다. 지금 도구 계층을 쓰는 것은 CLI와 MCP 서버다
- UWIN 화면 개편 시 도구가 깨지는 것은 감수하고, 셀렉터를 한 곳(`automation/`)에 모아 수선 비용을 낮춘다.
