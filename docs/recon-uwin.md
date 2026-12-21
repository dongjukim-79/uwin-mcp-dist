<!-- 배포판용 비식별 사본: 실제 부서코드·부서명·이름·품의번호는 가상 값(9xxxx·가상○○·0XXXXX)으로 바뀌어 있고, 원본에만 있는 일부 문서 링크는 열리지 않습니다. -->
# UWIN MCP — 프로젝트 컨텍스트

울산대학교 ERP 반복 업무를 자연어 명령으로 수행하는 자동화 도구.

## 시스템 지형

울산대 ERP는 크게 두 축으로 나뉜다:

- **UWIN** (`uwins.ulsan.ac.kr`, ASP.NET WebForms `.aspx`) — 행정 ERP 본체
- **그룹웨어** — 전자결재 등

진입은 통합로그인(SSO, `s.ulsan.ac.kr`)을 거친다. 로그인은 ID/PW 단일 (macOS 관찰 기준 보안플러그인·MFA 없음 — **Windows에서는 키보드 보안 프로그램 설치를 요구함**, 2026-09-13 사용자 보고). 공개 로그인 페이지 코드 확인(2026-09-13, 로그인 없이 조회): 키보드 보안은 라온시큐어 **TouchEn nxKey**이고, 라이브러리(`/resources/TouchEn/nxKey/js/TouchEnNx.js`)가 `navigator.platform`이 `Win32`/`Win64`일 때만 켠다 — 그 밖의 OS는 "미지원 OS"로 건너뛰며 대체 수단(가상키패드)도 구현돼 있지 않아 macOS는 그냥 로그인된다. 단, UWIN 진입 경로의 로그인 페이지(`idPwLogin.html?agentId=3`)는 Windows UA로 받아도 이 스크립트 태그가 **주석 처리**돼 있어, Windows의 설치 요구가 어느 화면에서 뜨는지는 Windows 실기기로 확인 필요(미정찰). 자격증명은 어디에도 저장하지 않으며 사용자가 SSO 창에 직접 입력한다 (2026-09-13 보안 점검으로 환경변수 자동 로그인 경로 완전 제거).

## 업무 로드맵 (단위 업무별 기능 확장)

단위 업무마다 독립된 자동화 기능(도구)을 하나씩 만든다. 순서:

1. **지출품의** ← 첫 대상 (가장 간단)
2. 지출결의
3. 구매요구
4. 검수
5. 이후 추가 단위 업무

## 아키텍처 결정 (2026-08-24 논의)

- **도구 계층**: 단위 업무별 결정적(deterministic) Playwright 스크립트 — `로그인`, `예산잔액조회(부서, 계정과목)`, `지출품의_기안작성(...)` 등. 사람이 검증한 고정 로직.
- **판단 계층**: LLM은 자연어 → 구조화 파라미터 파싱, 잔액 판단, 도구 호출 결정만 담당. 브라우저를 자유 조종하지 않는다.
- **확정은 사람**: 자동화는 기안 작성(임시저장)까지만. 최종 제출은 사용자가 직접. (재무 행위 안전장치)
- **형태는 2단계**: 1단계 Claude Code 스킬 + Playwright 도구(본인용 검증) → 2단계 로컬 웹앱 런처(부서 직원 공유, 주차등록 런처 패턴 재사용 — 이후 MCP 배포로 대체, 런처는 2026-09-13 별도 저장소로 분리). 도구 계층은 처음부터 양쪽에서 부를 수 있는 독립 모듈로 작성.
- **타인 비밀번호 저장 금지**: 부서 공유 단계에서는 각자 브라우저 창에서 직접 로그인, 그 세션 위에서 자동화 진행.
- **UI 자동화 vs 내부 엔드포인트**: WebForms XHR/postback 구조를 확인해 내부 HTTP 호출이 재현 가능하면 UI 클릭보다 우선 검토.

## 사용자 맥락

- 사용자는 겸직으로 여러 부서에 소속 — 명령 시 예산 사용 부서를 지정한다.
- 예시 명령: "재료비의 예산잔액을 확인해서 실험실 재료비를 사용하기 위해 지출결의를 해줘, 계정과목은 4323-01-001, 구입처는 쿠팡, 9월 7일 사용."
- 명령에 금액이 빠질 수 있음 → LLM이 되묻는다. 잔액 부족 시 동작 규칙은 미정 (그릴링 필요).

## 정찰 결과 (2026-08-24 프로토타입)

**관문 질문 "Playwright로 UWIN 자동화가 가능한가?" → 예 (확정).**

- 통합로그인: `https://uwin.ulsan.ac.kr` → `s.ulsan.ac.kr` 리다이렉트. 아이디/비밀번호 표준 textbox, 보안플러그인·가상키보드 없음.
- 새 UWIN 셸(`uwin.ulsan.ac.kr/nuwin/`): React SPA. 실제 업무 화면은 **iframe 안의 레거시 ASP.NET WebForms(`.aspx`, `__doPostBack`)** 로 로드. 양쪽 모두 접근성 트리·셀렉터가 깨끗하게 잡힘.
- 세션: 약 60분 타이머 + "시간연장" 버튼. 장시간 자동화 시 주기적 연장 필요.
- 소속(겸직) 전환: 상단 헤더의 `소속` combobox — 옵션 4개(가상공학부 / 가상공학전공 / 가상융합학부 / 가상지원실). 소속코드도 URL 파라미터로 노출됨 (가상공학부 = `90001`).

### 지출품의(내부품의) 경로

- 메뉴: **일반행정 > 회계관리 > 결의서관리 > 내부품의작성**
- 목록 화면: `GEFF/ACNT/B/CDB29U.aspx` — 기간·제목·소속·진행상태 필터 + 품의 목록 테이블 + [추가]/[삭제] 버튼
- [추가] → 새 탭 팝업 `GEFF/ACNT/B/CDB29U_01.aspx?gwisog_gb=N82001&cheo_cd=…&bu_cd=…&sosog_cd=…` — **URL 파라미터가 부서를 직접 지정** (자동화 시 URL 직행 가능성)

### 겸직 부서(신분) 전환 흐름

헤더 소속 combobox 선택 → "변경 확인" 대화상자 [확인] → "메뉴를 재구성합니다" 알림 [확인] → 셸 리로드. **이미 열린 업무 iframe에는 반영되지 않으므로 메뉴 재진입 필요.** 서버 세션에 신분이 저장되는 방식.

확인된 부서 코드 (bu_cd/sosog_cd, cheo_cd):
- 공과대학 가상공학부: `90001`, cheo_cd `90011`
- 가상공학대학 가상융합학부: `90003`, cheo_cd `90012`

### 내부품의등록 폼 필드 ID (WebForms, 안정적 셀렉터)

`CP1_txtHoegyeYy`(회계연도) · `CP1_txtGwanliNo`(품의번호, 신규=빈값) · `CP1_ddlFormGb`(품의서분류) · `CP1_txtSosogNm`(발의부서) · `CP1_AAA16U1_txtSosogCode/Name`(수신부서) · `CP1_txtAmt`(지출예정금액) · `CP1_txtJemog`(제목/적요) · `CP1_txtNaeyong`(내용) · 버튼: 조회/저장/닫기
- 등록 폼 필드: 품의서분류(combobox: 비정형품의서(지출)/환불, 간담회비, 회의비, 소모품비, 다과비, 인쇄, 기념품비), 발의부서, 수신부서(코드 검색), 지출예정금액, 보안여부, 제목(적요), 내용(27줄), [저장] 버튼
- 폼 하단에 **지출결의서 목록 서브테이블** (계정과목·예산부서·사업·세목·예산구분·재원구분·산출근거·지출항목·적요·지출예정금액·결의금액) — 품의와 결의가 한 화면 흐름으로 연결됨

### 품의서분류 체계 (사용자 확인, 2026-08-24)

- **품의서분류에 따라 폼 내용이 달라진다** → 분류별로 각각 정찰 필요.
- 크게 두 갈래: ① 비정형품의서(지출)/비정형품의서(환불) ② 정형 품의서(간담회비·회의비·소모품비·다과비·인쇄·기념품비). **모든 항목 정찰 필요.**
- 품의 시 각 예산 계정과목의 **잔액 확인이 선행**되어야 함 → 잔액 조회가 독립 도구로 필요.

### 2차 정찰 (2026-08-24, 테스트 품의 2026B0XXXXX 생성→삭제로 검증 완료)

**분류별 페이지 맵** — 드롭다운 변경 시 `form_gb` 파라미터와 함께 전용 페이지로 리다이렉트:

| 분류 | form_gb | 페이지 | 상세정보 고유 필드 |
|---|---|---|---|
| 비정형품의서(지출/환불) | H79000/H79001 | CDB29U_01 | 헤더 + 지출결의서 라인 방식 |
| 간담회비 | H79101 | CDB29U_11 | 참석자·장소·산출내역(단가*인원) |
| 회의비 | H79102 | CDB29U_12 | 참석자·장소·산출내역(단가*인원) |
| 소모품비 | H79103 | CDB29U_13 | 구입물품(`CP1_txtMulpumNm`)·구입처(`CP1_txtGeolaecheoNm`)·산출내역(단가*수량)·사용일(`CP1_txtSayongFrDt`) |
| 다과비 | H79104 | CDB29U_14 | 구입물품·구입처·산출내역(단가*수량) |
| 인쇄(복사,제본 등) | H79105 | CDB29U_15 | 제작명세·업체명·산출내역(단가*수량) |
| 기념품비 | H79106 | CDB29U_16 | 구입물품/구입처·지급대상(인원포함)·산출내역(단가*수량) |

- 정형 6종은 **예산정보(예산부서·회계구분·사업장·단위사업·계정과목·세목·산출근거)가 폼에 내장**된 단일 폼 + [원클릭예산] 버튼(CDB29U_04 팝업).
- 비정형은 헤더 저장 → **품의번호 발급(형식 `2026B0XXXXX`)** → [행추가(예산)] CDB29U_02 / [행추가(비예산)] CDB29U_05 팝업으로 지출결의서 라인 추가 → [전자결재] 버튼(`Batch()`)으로 상신.

**예산잔액 (요구사항 3 해결)**: CDB29U_04/CDB29U_02 팝업의 그리드가 부서 전체 예산 계정 목록을 제공 — 계정과목명, 사업명, **예산잔액(원)**, 그리고 숨은 컬럼으로 회계구분(H02004)·사업장(E16001)·계정과목코드·예산요구번호 등 전체 코드. 계정 표기 체계 = `계정(4자리)-세목(2자리)-사업(3자리)` (예: 1314-01-001, 사용자 예시 4323-01-001과 동일 체계). 예산부서 드롭다운: [90005]교학행정팀 / [90003]가상융합학부 / [90006]대외홍보팀 / [90007]국제교류팀. **잔액 조회 도구는 이 팝업 그리드 파싱으로 구현.**

**검증 규칙 (실제 오류로 확인)**:
- 발의부서가 대학(학생)소속이면 **수신부서를 교학행정실(팀)로 지정해야 저장됨** (가상융합학부 → 90005 가상공학대학 교학행정팀).
- 수신부서 코드는 텍스트 입력만으로는 서버에 반영되지 않음 — **소속코드조회 팝업(AAA16U)에서 행을 클릭(SendCode)해야** 정상 등록. 팝업 검색: `CP1_txtSearch` + `CP1_butSearch`.

**자동화 구현 시 함정**:
- 저장·삭제 시 JS `confirm()` 발생 — **Playwright에서 dialog 핸들러를 사전 등록하지 않으면 행이 멈춤** (MCP 브라우저는 크래시함). `window.confirm` 오버라이드 또는 `page.on('dialog')` 필수. 성공/실패 메시지도 `alert()`로 옴 ("자료를 저장하였습니다" / "오류 : …").
- WebForms 숨은 서브밋 버튼(class `skip`)은 보이지 않아 클릭 불가 → `__doPostBack('ctl00$…','')` 직접 호출.
- 업무 화면은 **직접 URL 진입 가능** (셸 iframe 없이 CDB29U.aspx 등 단독 로드됨). 세션 쿠키는 브라우저 프로필에 유지되어 재로그인 없이 지속.
- 작성 상태 품의는 [삭제] 버튼으로 완전 삭제됨 (목록 0건 확인).

### 3차 정찰 (2026-08-24, 티켓 01 구현 중 라이브 확정)

**통합로그인(SSO) 폼** — `s.ulsan.ac.kr/authentication/idpw/idPwLogin.html`:
- 필드: `#id`(아이디) · `#pw`(비밀번호) · 제출은 `a.btn-login` (submit 버튼 아님)
- 숨은 `#captcha` 필드 존재 — 평소 비표시. **보이면 자동화 불가**(수동 로그인 필요) → 사전 감지 후 중단.
- `uwin.ulsan.ac.kr/nuwin/` 진입 시 SSO 리다이렉트는 **JS로 지연 발생** — goto 직후 URL 검사로는 판별 불가, 셸 마커/SSO 폼 출현을 폴링해야 함.
- SSO 로그인 성공 후 **그룹웨어(`gw.ulsan.ac.kr` ezPortal)로 착지** — nuwin 셸은 재진입(`goto /nuwin/`) 필요. 재진입 시 SSO 자동 통과.

**nuwin 셸 마커·세션 API**:
- 로그인 성공 마커: `#ddlSosog`(소속 select, 신분 전환용) · 헤더 `.header-wrap`(사용자명 + 세션 타이머 "59:55 남음" + 시간연장/로그아웃)
- `GET /nuwin/api/auth/user` — 세션 유효 시 200 + `{userId, userNm, sabeon, sosogCd, sosogNm, daehagCd, hagbuCd, roleId…}`, 만료 시 **401**. 페이지 없이 HTTP만으로 세션 생존 확인 가능 (auth 빠른 경로 ~0.5초).
- `GET /nuwin/api/auth/isLogin` — 항상 200, `result: true/false`.
- 셸이 부르는 기타 API: `/nuwin/api/system/menu/get`, `/nuwin/api/system/common/ListDualRole`(겸직 목록 추정 — 티켓 02 후보), `ListBdgtExct`(예산 관련 추정 — 티켓 03 후보).
- **주의**: 신규 로그인 직후 `auth/user`의 `sosogNm`은 "가상공학대학 가상지원실"(90004)인데 셸 `#ddlSosog` 선택값은 "가상융합학부"였음 — API 소속과 화면 신분이 다를 수 있다. 신분 판별·전환 기준은 티켓 02에서 확정할 것.
- 세션 쿠키는 전부 `uwin.ulsan.ac.kr` 도메인 (`.AspNetCore.Session`, `accessToken`, `ASP.NET_SessionId` 등, 만료=세션). storageState 재사용으로 재로그인 없이 지속 확인.

### 4차 정찰 (2026-08-24, 티켓 02 구현 중 라이브 확정)

**신분 전환 흐름 정정** — 1차 정찰의 "confirm 2회"는 네이티브 `confirm()`이 아니라 **셸 자체 React 모달**("변경 확인" → 확인/취소 버튼)이었다. `page.on('dialog')`로는 잡히지 않으며 모달의 [확인] 버튼을 직접 클릭해야 한다. (WebForms 업무 화면의 저장·삭제 confirm은 네이티브가 맞음 — 2차 정찰.)

**겸직 신분 4종 전체 코드 확정** — `#ddlSosog` option value 형식 `"cheoCd buCd sosogCd 이름…"`:

| 신분 | sosog_cd | bu_cd | cheo_cd |
|---|---|---|---|
| 공과대학 가상공학부 | 90001 | 90001 | 90011 |
| 공과대학 가상공학부 가상공학전공 | 90002 | 90001 | 90011 |
| 가상공학대학 가상융합학부 | 90003 | 90003 | 90012 |
| 가상공학대학 가상지원실 | 90004 | 90004 | 90012 |

**신분 판별 기준 확정** — `GET /nuwin/api/auth/user`의 `sosogCd/sosogNm`은 신분을 바꿔도 **원소속(가상지원실 90004)으로 고정** — 인사 원장 값이다. **현재 신분의 진실은 셸 `#ddlSosog` 선택값뿐.** 신분 확인·전환은 반드시 셸 페이지에서 한다 (`getCurrentIdentity`/`switchIdentity`, `automation/lib/uwin.js`).

### 5차 정찰 (2026-08-25, 티켓 03 구현 중 라이브 확정)

**WebForms 직접 진입 정정** — 업무 파라미터만으로는 `NullReferenceException`. 셸 메뉴가 여는 것과 동일한 **전체 쿼리가 필요**하다:
`CDB29U.aspx?gubun=H&gwisog_gb=N82001&UWIN_CD=H&SYSTEM_CD=C&seq=1&pid=DBCDB29U&IS_ADMIN=1`
(2차 정찰의 "직접 URL 진입 가능"은 이 형태 기준. `pid` 등 누락 시 서버 오류.)

**소모품비 폼 진입 체인** (`automation/budget.js` 구현 경로):
1. 목록 `#CP1_btnNew`([추가]) → 새 탭 `CDB29U_01.aspx?gwisog_gb=N82001&gwanli_no=&cheo_cd=…&bu_cd=…&sosog_cd=…` — **파라미터는 서버 세션의 현재 신분에서 유도됨** (URL 조작이 아니라 신분 전환이 부서 결정)
2. `#CP1_ddlFormGb` = `H79103` 선택 → `CDB29U_13.aspx`로 리다이렉트 (동일 파라미터 + form_gb)
3. `#CP1_btnYesan`([원클릭예산]) onclick `SetWindowOpen('/GEFF/ACNT/B/CDB29U_04.aspx?gwisog_gb=N82001&hoegye_yy=2026&cheo_cd=…&bu_cd=…&sosog_cd=…', …, 'CP1_hdnYesanyoguNo','CP1_txtSanchulgeungeoNo','CP1_txtYesanSosogCd', …, 'CP1_btnYesanSelect')` — 팝업이 SendCode로 이 필드들에 값을 되돌려줌 (티켓 04에서 사용)

**CDB29U_04 "사용계정등록" 팝업 구조**:
- `#CP1_ddlYesanSosogCd` 예산부서 드롭다운 — 선택 변경 시 WebForms postback으로 문서 전체 리로드. 옵션은 신분에 따름 (90003 신분: 90005 교학행정팀 / 90003 가상융합학부 / 90006 대외홍보팀 / 90007 국제교류팀)
- `#CP1_grdView` 그리드 18컬럼: 0~6 표시(순서 · 회계구분/사업장 · 계정과목 "1314 기계기구매입비 01 실험실습 기자재" · 재원/예산구분 · 사업명/단위사업 · 산출근거 "001 [기계] 학부실험기기구입비" · 예산잔액), 7~17 숨김(회계연도 · 회계구분 H02004 · 사업장구분 E16001 · 예산부서 · 사업코드 · 재원구분 H03001 · **계정과목코드 7자리**(2131401 = 계정1314+세목01) · 예산구분 H04003 이월/H04005 배정 · 단위사업코드 · 산출근거코드 · 예산요구번호)
- 검증: 90003 = 151행 (1314-01-001 잔액 5,080,000 일치) / 90005 = 4행

### 6차 정찰 (2026-08-25, 티켓 04 구현 중 라이브 확정 — 저장→삭제 왕복 실증)

**예산행 선택 메커니즘 구체화** — 2차의 "행 클릭"은 정확히는 **산출근거 셀 안의 앵커** `<a href="javascript:__doPostBack('ctl00$CP1$grdView','$<0-based 행번호>')">` 클릭이다. td/tr 클릭은 무반응(핸들러 없음). 앵커 postback 후 팝업이 opener 폼에 값을 쓰고 스스로 닫힌다. 반영 확인 필드: `CP1_txtGwamogCd/Nm`(계정) `CP1_txtSemogCd/Nm`(세목) `CP1_txtSanchulgeungeoNo/Nm`(산출근거) `CP1_txtYesanSosogCd/Nm`(예산부서) `CP1_txtDanweiSaeobCd/Nm`(단위사업) + hidden `CP1_hdnYesanyoguNo`(요구번호) `CP1_hdnYesanGb` `CP1_hdnJaewonGb` `CP1_hdnSaeobCd` `CP1_hdnGyejeongCd`.

**금액 입력 메커니즘** — `CP1_txtAmt`는 **readonly**. 산출내역(`CP1_txtSanchulNaeyeog`)의 `onblur="return validDigit(...)"`이 입력 문자열에서 `0123456789*/+-().`만 남기고 **eval**한 결과를 txtAmt에 쓴다. 즉 산출내역은 "토너 50,000원*2개"처럼 곱셈기호가 `*`여야 한다 — **`×`는 제거되어 자릿수 붙음 사고 발생**(somopum.js가 ×→* 정규화 + 계산 결과를 plan.amount와 대조).

**소모품비 폼 추가 사실**:
- 발의부서(`CP1_txtBaluiSosogCd/Nm`)는 readonly — 서버 세션 신분에서 자동 결정. URL/입력 조작 불가.
- 수신부서는 `CP1_AAA16U1_*` 컴포넌트: `CP1_AAA16U1_btnPopup` → 소속코드조회 팝업(`CP1_txtSearch` 입력 + `CP1_butSearch`) → 행 앵커 클릭(SendCode)으로만 반영. 기본값은 발의부서 자신.
- 수신부서 검증 오류 실문구: **"오류 : 발의부서가 대학(학생)소속 이거나 대학원(학생)소속은 수신부서를 교학행정실로 지정해야 합니다."** (alert, 네이티브) — 가상융합학부는 90005 지정 후 재저장으로 통과.
- 저장·삭제의 confirm/alert는 네이티브 맞음 — `page.on('dialog')` 핸들러로 정상 처리 확인. 성공 시 "자료를 저장하였습니다" + `CP1_txtGwanliNo`에 품의번호 채워짐.
- 사용일(`CP1_txtSayongFrDt`) 형식 `yyyy.MM.dd`.

**삭제 흐름** — 목록에서 `CP1_btnFrDt`(3월1일~현재 조회) → 품의번호 행의 checkbox → `CP1_btnDelete` → confirm/alert → 재조회 시 0건.

**품의번호는 삭제 후 재사용됨** — 2차 정찰 테스트 품의와 이번 테스트 품의가 **둘 다 2026B0XXXXX**. 번호를 영속 식별자로 쓰지 말 것.

- 검증: plan.json(1314-01-001, 10,000원) → 저장 2026B0XXXXX(수신부서 자동 지정 포함, 10.7초) → `--delete` + 재조회 0건 왕복 성공.

### 7차 정찰 (2026-08-25, v2 — 정형 5종 폼 라이브 확정)

정형 6종 폼은 **구조가 균일**하다: 기본정보(RO) + 발의/수신부서(AAA16U1) + 예산정보(원클릭예산, RO) + `CP1_txtJemog`(적요) + 분류별 고유 필드 + `CP1_txtSanchulNaeyeog`(onblur validDigit → `CP1_txtAmt`) + `CP1_txtRem`(비고) + `CP1_btnSave`. 차이는 아래뿐:

| 분류 | 페이지 | 사용일 필드 | 고유 필드 |
|---|---|---|---|
| 소모품비 H79103 | _13 | `CP1_txtSayongFrDt` | `CP1_txtMulpumNm`(구입물품) `CP1_txtGeolaecheoNm`(구입처) |
| 다과비 H79104 | _14 | `CP1_txtSayongFrDt` | 〃 |
| 간담회비 H79101 | _11 | **`CP1_txtSayongDt`**(지출일자) | `CP1_txtChamseogja`(참석자) `CP1_txtJangso`(장소) |
| 회의비 H79102 | _12 | **`CP1_txtSayongDt`** | 〃 |
| 인쇄 H79105 | _15 | `CP1_txtSayongFrDt` | `CP1_txtMulpumNm`(제작명세) `CP1_txtGeolaecheoNm`(업체명) |
| 기념품비 H79106 | _16 | `CP1_txtSayongFrDt` | 물품·구입처 + `CP1_txtJigeubDaesang`(지급대상) |

- 수신부서 검증·저장 alert·원클릭예산·validDigit 동작은 6종 모두 동일 (회의비·기념품비 실측).
- 구현: `automation/lib/jeonghyeong.js`(FORM_TYPES 맵 + 공용 흐름) + `automation/pumui.js`(통합 CLI). `somopum.js`는 별칭.
- 검증: 회의비(--headed, 4238-05-009) 저장→삭제 왕복, 기념품비(4325-79-001, 지급대상 포함) 저장→삭제 왕복. 다과비·인쇄는 검증된 두 폼의 구조적 부분집합(동일 필드 ID)이라 실측 생략.
- 분류-계정 강제 검증은 서버에 없는 것으로 보임(회의비 분류 + 학생행사지원비 계정 저장 통과) — 어울림 판단은 판단 계층 몫.

### 8차 정찰 (2026-08-25, v3 — 비정형 품의 라이브 확정, 저장→삭제 왕복 실증)

**헤더(CDB29U_01)** — 신규 진입 기본 분류 = 비정형품의서(지출)(H79000). 편집 필드: `CP1_txtJemog`(제목) `CP1_txtNaeyong`(내용, textarea 27줄) `CP1_chkBoan`(보안). `CP1_txtAmt`(지출예정금액)는 RO — **라인 합계로 자동 갱신**. 저장 → 품의번호 발급(수신부서 검증 규칙 동일). **저장 후에야** [행추가(예산)](`CP1_btnNew`→`CDB29U_02.aspx?gwanli_no=…` 팝업) · [행추가(비예산)](`CP1_btnBiyesan`→CDB29U_05, 미정찰) · [행삭제](`CP1_btnRowDelete`) · [삭제](`CP1_btnDelete`) · **[전자결재](`CP1_btnGyeoljae`, `Batch()` — 접근 금지)** 버튼이 나타난다.

**저장된 품의 직접 재진입** — `CDB29U_01.aspx?gwisog_gb=N82001&gwanli_no=<번호>&cheo_cd=…&bu_cd=…&sosog_cd=…` (목록 페이지로 WebForms 세션 수립 후).

**라인 팝업(CDB29U_02, "사용계정등록")** — CDB29U_04와 **동일한 18컬럼 예산 그리드** + `CP1_ddlYesanSosogCd`(예산부서, postback). 예산행 앵커 클릭 시 **팝업이 닫히지 않고** RO 필드에 반영(`CP1_txtGwamogNm`·`CP1_txtJanaegAmt`(잔액)·`CP1_txtSanchulGeungeoNm` 등). 입력: `CP1_txtJeogyo`(적요) · `CP1_ddlHangmogGb`(지출항목 16종: 정형 6종 + 강사료(초과/외래) H79201 · 특강료(외부) H79202 · 학생아르바이트비 H79203 · 근로장학금 H79204 · 특별수당(내부) H79205 · 학생간담회경비 H79207 · 상품권 H79208 · 장학금 H79209 · 수기입력 H79999) · `CP1_txtSanchulNaeyeog`(validDigit→`CP1_txtAmt`) · `CP1_txtGitaSayu` · `CP1_chkOehwaSonggeumYn`. [저장] 후 "자료를 저장하였습니다" — **팝업 유지(연속 추가 가능)**.

**라인 목록·삭제** — 폼의 repeater 체크박스 `CP1_repList_chkSel_<n>` + 전체선택 `chkAll` → [행삭제] → "행삭제되었습니다", 합계 즉시 갱신. 라인 전체 삭제 후 폼 [삭제] → "자료를 삭제하였습니다".

**잔액은 작성 상태 품의를 차감하지 않는다** — 20만원 품의 저장 직후에도 그리드·라인 팝업의 잔액이 그대로(700,170). 잔액 검사 시 "이미 올린 작성/진행 중 품의"는 반영 안 됨을 유의.

- 구현: `automation/lib/bijeonghyeong.js` + `pumui.js` 라우팅(plan.type 비정형*, `--delete --type 비정형`).
- 검증: 2라인(소모품비 1,000 + 회의비 2,000) 저장 2026B0XXXXX → 라인 행삭제 ×2 → 품의 삭제 → 목록 0건.

### 9차 정찰 (2026-08-25, 목록·재사용 구현 중 라이브 확정)

**목록(CDB29U) 필터** — `CP1_txtFrDt`/`CP1_txtToDt`(기간, 기본 최근 1개월) · `CP1_txtJemog`(제목 부분검색) · 소속(AAA16U1) · 진행상태 체크박스 `CP1_chkSangtae1~6` · `CP1_chkDamdangYN`(본인 작성만) · [조회]=`CP1_btnRetrieve`, [3월1일~현재 조회]=`CP1_btnFrDt`.

**행 앵커가 분류를 드러냄** — 품의번호 앵커의 onclick이 `pop('CDB29U_1x.aspx?gwisog_gb=N82001&gwanli_no=…')` 형태로 분류별 페이지를 직접 가리킨다 (_01 비정형/_11~_16 정형). 행 셀: [품의번호, 제목, 지출예정금액, 발의일자, 결의금액, 진행상태].

**저장된 품의 직접 열기** — 앵커 URL에는 부서 파라미터가 없어 그대로 열면 NullReferenceException. **`&cheo_cd=…&bu_cd=…&sosog_cd=…`(현재 신분)를 보강**하면 열린다(목록 페이지로 WebForms 세션 수립 선행). 결재완료 품의도 읽기 가능 — 재사용(과거 품의 복제)의 기반. 구현: `automation/lib/list.js`.

### 10차 정찰 (2026-08-25, 결재창 단계 확인형 — 사용자 입회, ADR-0003 경계 확정)

**결재 준비 전 경로 확정** (테스트 품의 왕복으로 실증):

1. UWIN 품의 폼(저장 후): `CP1_btnGyeoljae` **"결재올림"** 클릭 → 그룹웨어 새 창
2. **겸직 선택** (`gw.ulsan.ac.kr/ezApprovalConn/ConInit/UWinApproval?seqid=…`): "현부서: ○○" 표시, `#btnOK`(확인, `actTransfer()`) / 겸직(`opWinJobList()` — 겸직부서 변경 팝업). [확인]은 **자기 창을 닫고 기안창을 새로 연다**
3. **기안창** (`ezApprovalG/ezWebHWP/ezDraftUIWHWP?formURL=….hwp&DraftFlag=DRAFT&linkkey=…`): 본문은 **한컴 웹에디터**(iframe, hwp.ulsan.ac.kr:8443)의 HWP 서식. 상단 메뉴(LI): `#btnSendDraft` 결재올림(=**상신**) · `#btntotaldocinfo` 결재정보 · `#btnFileAttach` 파일첨부 · `#btnAprDocAttach` 공문첨부 · `#btnOpinion` 의견 · `#btnhistory` 변경내역 · `#btnGongRam` 공람자 지정
4. **결재정보 패널** (`#btntotaldocinfo` → iframe `ezApprovalG/ezLINE/ezApprovalInfo`), 탭 5개:
   - **결재선**: 조직도/즐겨찾기(`ChangeLineTab('Temp')` — **그룹웨어 자체 결재선 저장 기능**)/위원회원 + `#textUser` 이름검색 + `arrow_right`(`btnAprLineArrowAdd()`)/`arrow_left`/상하이동 + 결재유형 select(`lvAPRLINE_TR_0select`, 예: 018)
   - **수신자**: `textUser2` + `InsertRec()/DeleteRec()` 계열
   - **기록물철**: 분류 select(`selTaskCategory`/`selTaskMCategory`) + 철이름 검색(`selSearchOption`+`Cabinetkeyword`) + [부서철보기](`Cabinetinfo_ini()`)
   - **문서정보**: 보안등급(`selSecLevel`) · 공개여부(`rdoSecType*`) · 긴급/보안(`AprUrgency`/`AprSecurity`) · 시행일(`idDatepicker`) · 요약(`taSummery`)

**상신 금지 셀렉터 확정 (ADR-0003 불변식 1)**: 기안창의 `#btnSendDraft`(`btnSendDraft_onclick()`) — 코드 등장 시 반려.

**복구 메커니즘 (실증)**:
- 결재올림 클릭만으로 그룹웨어 기안문서(seqid/linkkey)가 생성되고 UWIN 폼 버튼이 `CP1_btnCancel` **"결재취소"**로 바뀐다.
- `CP1_btnCancel` 클릭 → alert "전자결재 기안문서의 삭제 및 진행상태가 [작성]으로 바뀌었습니다" → 완전 복구.
- 결재 연동 상태에서 결재올림을 다시 눌러도 기존 기안문서를 자동 삭제하고 재기안한다.

**함정**: 겸직 선택 창은 [확인] 시 스스로 닫히고 새 창을 열므로 `context.waitForEvent('page')`를 클릭 전에 걸어야 한다. 기안창 로딩(한컴 에디터)은 6~8초 여유 필요.

### 11차 정찰 (2026-08-26, 결재 준비 도구 실전 검증 중 발견)

**이중 세션 불일치** — nuwin 셸의 신분(`#ddlSosog`)과 WebForms 쪽 서버 세션의 신분이 어긋날 수 있다(셸=90003인데 원클릭예산 예산부서 드롭다운=90001만 노출). 원인 미상(별도 브라우저의 동일 storageState 공유, 대량 스캔 등 후보). **복구: 신분을 다른 부서로 갔다가 돌아오는 왕복 전환**으로 양층이 동기화된다. 신분 의존 흐름에서 드롭다운 옵션이 기대와 다르면 이 케이스를 의심할 것.

**결재 준비 도구 실증** (`automation/gyeolje.js` + `lib/gyeolje.js`) — 저장→결재올림→겸직 확인→결재정보→결재선 세트 적용(이름검색+직위 힌트)→리스트 검증→창 유지까지 2건 연속 성공(35~50초). 결재유형은 시스템이 직위 기반 자동 배정(기안/검토/결재). 결재창 프로세스는 창이 닫힐 때까지 대기하다 종료.

### 12차 정찰 (2026-08-28, 공통업무 5종 L2 구조 정찰 — 열람+빈 팝업만, 저장 없음)

산출물: `<데이터 폴더>/recon-map/l2/<pid>.json`·`.png` (`automation/recon-l2.js`, 경로는 `node automation/lib/paths.js recon`). 대상: ADR-0005 공통업무 5종.

**직접 URL 진입 불안정** — 같은 URL이 어떨 땐 정상 렌더, 어떨 땐 셸 홈(`/NUWIN/`)으로 튕긴다 (CDB30S·CIH05S에서 재현). 셸의 활성 시스템(UWIN_CD) 상태 의존 의심. **복구 패턴: 같은 시스템·같은 메뉴 계열 화면(예: CDB29U 목록)을 먼저 연 뒤 진입하면 성공** (CDB30S로 확인). L1 때 원스탑 화면들이 얕게 잡힌 원인도 이것.

**CAC27S 출장신청및정산** (일반행정·복무관리) — 실작업 화면. 원스탑 CAC27G는 이미지맵 안내 랜딩(area `urlCall()`)일 뿐. 목록 + `#CP1_tbarBtn_New`(추가) → **같은 페이지에서 신청 폼 전환**(39필드, 탭 4: 출장정보·출장자·출장예산·출장정산). 진행상태 머신: **출장작성→출장신청→(출장반려)→출장접수→정산신청→(정산반려)**. '출장작성'이 저장 상태 — ADR-0006 경계로 저장까지 자동화 가능. 주요 필드: 연도/학기, 출장지역/경유지, 기관명/목적, 출장구분(일반출장·교육출장·협의회및세미나·학회·연구활동), 기간/시간, 접수부서(공용 소속검색 `COM_Sosog_Search_011`), 신청부서. 버튼: 저장(`CP1_tbarBtn_Save`)·목록·**출장내역삭제**(`CP1_tbarPrc_Etc1` — 테스트 뒷정리 가능)·인쇄. 참고 링크: 작성 매뉴얼(구글사이트)·여비기준지침 PDF.

**CDB30S 결의서내역** (일반행정·회계관리) — 조회형. 신분 90003 + 경유 진입 필요. 필터: 회계연도·회계구분·사업장·발의소속(`CP1_ddlBaluiSosogCd`)·적요·발의일자 범위·결의서구분·결재여부·진행구분 + `CP1_btnRetrieve`(조회). 부가: (세금)계산서조회·가상계좌조회·거래처별 입금확인서 인쇄·삭제. 자동화는 조회·읽기 중심.

**CCD005 예산전용신청(G)** (일반행정·예산관리) — **DevExpress 그리드 인라인 편집 패턴** (정형 폼과 다름). 조회 필터(회계년도·사업장·예산부서·전용구분·전용계정구분) + `CP1_btnAdd2`(추가, `go_Pop(-100)`) → 그리드에 편집 행 생성(DXEditor 0~25). 삭제는 `CP1_btnSave2`(`SaveGridCmd(gridView)`). 신청 후 승인 상태 흐름(`seungin_gb`) 존재. 엔진에 그리드 편집 패턴 추가 필요.

**CIH05S 출입권한신청** (원스탑·총무업무) — 이미지 안내 랜딩(신규신청 절차: 대상자 입력→호실 검색·입력→호실추가→**전자결재**→상황실 방문). 페이지 렌더가 간헐적이고(콘텐츠 없이 뜨는 경우 다수) "신규신청 바로가기"의 목적지 프로그램을 아직 확보하지 못함 — **미확인**. 절차에 전자결재가 포함되므로 ADR-0006상 자동화는 신청서 작성까지.

### 13차 정찰 (2026-08-28, L3 실입력 — CAC27S 왕복 실증 + CCD005 신청 구조 확정)

**CAC27S 출장신청 저장→삭제 왕복 성공** (사용자 승인 하 [테스트] 표기, 신청번호 20265717):

- 신청 폼의 실체는 **CAC27U.aspx**(P1=기간시작, P2=기간끝, P3=부서명 쿼리). 목록에서 [추가] 클릭 시 전환.
- **접수부서 필수** (누락 시 alert "접수부서를 입력하셔야 합니다"). 소속검색 팝업 = **CPopSosogSearch.aspx** (새 창): `CP1_txtKeyword` 입력 → `CP1_tbarBtn_Search` → 결과 행 앵커 클릭 → 창 닫힘. 직원의 접수부서는 "총무처 총무인사팀" (CAC27G 안내 기준).
- 날짜 형식 `2026.09.15` (마침표). 시간은 `CP1_ddlFr_tm`/`CP1_ddlTo_tm` (01~24).
- 저장 `CP1_tbarBtn_Save` → alert "저장되었습니다" → 신청번호 발급, 진행상태 **'출장작성' 유지** (제출 아님 — ADR-0006 경계 안).
- 목록 재진입: 행의 출장시작일 앵커 `__doPostBack('ctl01$CP1$grdView','sel_frDt$N')`.
- 삭제: 폼 툴바 `CP1_tbarPrc_Etc1`(출장내역삭제) → confirm "출장신청내역을 삭제하시겠습니까?" accept → 목록 0건 확인.

**CCD005 예산전용신청 구조 확정** (입력·제출 없이 정찰만):

- 진입 함정 추가: **GUWIN 인증 게이트로 튕김**(`GUWIN/Default.aspx?ReturnUrl=...`) 발생 — 같은 계열 화면 경유 후 재시도로 복구 (12차 경유 패턴의 GUWIN 변형).
- [추가](go_Pop)의 실체는 **iframe 모달 `CCD005_10.aspx?rowState=C`** ("관전용신청"). 메인 프레임 덤프에는 안 잡힘 — 프레임 열거 필수.
- 모달 구성: 신청항목 그리드 + [전출 예산 추가](`CP1_sincheongPage_btnjeonchul`, moveJeonchulTab) / [전입 예산 추가](`btnjeonib`) + 전용사유(`CP1_sincheongPage_mmjeonyong_sayu_I` textarea) + **[승인요청]**(`btnseungin_yocheong`, postback).
- 전출 예산 추가 탭: 부서 예산 목록(원클릭예산과 동일 데이터 — 세목·잔액), 세목 앵커 클릭으로 전출 선택 → 변경 내역 입력(변경 전 총 금액/전출 금액/변경 후 총 금액, 적요·산출근거·금액).
- **주의: 작성(임시저장) 버튼이 없다 — 유일한 커밋이 [승인요청].** 자동화 경계는 "모달 입력 완료까지, 승인요청 클릭은 사람"이 ADR-0006과 정합. 왕복 테스트는 승인요청 제출을 수반하므로 보류(사용자 결정 대기).

**CCD005 승인요청은 회수 불가** (2026-08-28 사용자 확인 — 실무 경험). 자동화 경계 확정: **모달 입력 완료까지 자동, [승인요청] 클릭은 사람** (품의 확정 패턴과 동일). 모달은 저장 전이므로 창이 닫혀도 잔여물 없음.

**CAC27S 추가 확정 (lib/chuljang.js 구현 중)**:

- **기관명(학회) 필수** — 누락 시 alert "기관명(학회)을 입력하셔야 합니다" (CAC27G 안내의 "해당 없을 시 공백"과 달리 서버가 요구. 해당 없으면 "해당없음" 등 명시).
- **날짜 필드 경합**: 시작일 변경이 유발하는 재렌더와 종료일 입력이 경합해 종료일이 비결정적으로 지워짐 → **저장 직전 핵심 필드 값 재검증·재입력 패스 필수**.
- CLI 왕복 재검증 완료: `chuljang.js --json`(저장, '출장작성') → `--delete "<출장명>"`(삭제) — 진입 튕김 자동 복구 포함.

**CDB30S 결의서내역 조회**(lib/gyeoluiseo.js): 경유 진입 + 조회 + 그리드 파싱 동작 확인. 단 **결의서는 품의 결재 후 품의에서 생성**되므로 실데이터 검증은 사용자가 실품의 결재 후 진행 예정. 결과 그리드는 1건당 3행 복합 레이아웃 — 실데이터로 파서 보강 필요.

### 14차 정찰 (2026-08-28, 출입권한신청 CIH09U 확정 + 저장→삭제 왕복 실증)

**신규신청 실화면 = CIH09U** — CIH05S 랜딩 이미지맵 area href `CIH09U.aspx?&UWIN_CD=A&SYSTEM_CD=&seq=1&pid=FBCIH09U`. 랜딩의 또 다른 area '이용안내매뉴얼' → bit.ly/3LZIMhd (행정실무 참고서 출입·방범). 매뉴얼 참고처 모음: docs/references/uwin-manuals.md.

- **A계열(원스탑) 진입 튕김 복구**: 다른 A계열 화면(CAC27G) 경유 후 재시도 — H계열의 CDB29U 경유 패턴과 동형.
- 목록(CIH09U): 진행상태 **작성→신청→접수→반려**. [추가](`CP1_tbarBtn1_New`) → 같은 탭 CIH09U_01 폼(사번·성명·소속 프리필). [삭제](`CP1_tbarBtn1_Delete`)는 행 체크박스 선택 후.
- 폼(CIH09U_01): 건물 팝업 `CPopGeonmulSearch.aspx`(새 창, CPop 표준: `CP1_txtKeyword`+`CP1_tbarBtn_Search`), 호실 팝업 동형. **함정 1: 검색 결과가 1건이면 팝업이 자동 선택 후 스스로 닫힘** — 행 클릭 프라미스가 'page closed'로 거부되므로 닫힘=성공으로 처리. **함정 2: 폼 안의 [호실추가] 버튼 id가 목록의 [추가]와 동일**(`CP1_tbarBtn1_New` 재사용).
- 카드종류 라디오는 '신분증' 기본 선택. 사유 = `CP1_txtSayu`.
- [호실추가] → alert "KT해당 호실이 작성되었습니다. 추가로 신청 건이 없을 시, **전자결재를 진행**하시기 바랍니다" + 관리번호 발급('작성' 상태) — ADR-0006 경계 그대로. 전자결재 결재선(매뉴얼): 본인 기안→총무인사팀 협조→소속 팀장 전결, 이후 신분증 지참 종합상황실 방문.
- 왕복 실증: 관리번호 20260939 생성([테스트] 사유) → 목록 체크+[삭제](confirm "해당 작성건을 삭제 하시겠습니까?" → alert "해당 출입인가건이 삭제되었습니다") → 재조회 0건. 구현: `lib/chulip.js` + `automation/chulip.js`.

### 일일자율점검 [CUC002] — L2·L3 (2026-09-21)

일반행정 > 산업안전 > 안전보건점검. 화면 사실 상세는 데이터 폴더 `recon-map/l3/CUC002-notes.md`.

- **기술 스택이 다르다**: DevExtreme DataGrid + toastui-calendar + axios. DevExpress 포스트백이 아니라 저장프로시저 호출(`CUC002.aspx/SpGetData`, `setData(spIndex, spParam)`)로 움직인다. 진입 전 레거시 SSO 쿠키(.UWINAuthCookie)가 필요한 것은 CCD005와 같다.
- 목록(부서원별 실시율) → 행 클릭 `go_CUC002_S1(row)` → 상세 달력 `CUC002_S1.aspx` → 점검 등록 팝업 `CUC002_P2.aspx`.
- 달력 상태 4종: `jg_confirm`(○ 완료) · `jg_check`(△ 책임자 미승인) · `jg_nocheck`(Ⅹ 미실시) · `jg_na`(N/A 대상 아님). 날짜 헤더는 `<span id="YYYYMMDD">`.
- **날짜 클릭(`clickDay`)은 X가 아니라 N/A 처리다**: 빈 칸·Ⅹ 클릭 → 확인창 없이 즉시 N/A 생성(`rowState='C'`, SP `NA처리`). 이미 N/A면 "N/A 처리를 취소 하시겠습니까?" 확인 후 취소(`rowState='D'`) — **되돌릴 수 있다**.
- **되돌릴 수 없는 것은 Ⅹ 쪽이다**: `validateJeomgeom`이 오늘이 아닌 날짜의 미실시 건에 대해 점검 등록 팝업을 막는다(지난 날의 Ⅹ는 점검으로 메울 수 없음. 그 칸을 N/A로 바꾸는 것은 가능).
- 토·일은 시스템이 미리 N/A로 넣어 둔다 → 평일 공휴일·연차만 클릭 대상.
- 실증(2026-09-21): 추석 9/24·9/25를 각각 클릭 → 즉시 N/A 생성, 다른 날짜 변화 없음.
- **점검 등록 팝업 `CUC002_P2`**: S1에서 `go_CUC002_P2({jeomgeom_ymd, jeomgeom_cd})`로 연다(날짜 헤더 클릭은 N/A가 되므로 금지). `#jeomgeom_val_all`(G 양호/P 불량/N 해당없음) + [일괄적용] → [저장] → `mainGrid.callGridSP('저장')`. [승인]·[승인취소]는 관리감독자 몫이라 자동화에서 누르지 않는다.
- 실증(2026-09-21): 당일 점검 15개 항목 일괄 양호 저장 → 달력이 Ⅹ에서 **△(책임자미승인)**으로, 미실시 0건. 점검자 저장까지가 자동화 범위이고 승인은 관리감독자가 한다.

### 지식재산권신고 [EDE26A → EDE26U] — 15차 정찰 (2026-11-15, 읽기 전용 + 저장 시도 1회)

원스탑 › 지식재산권 › 지식재산권신고. 구현: `lib/jisik.js` + `automation/jisik.js`, MCP `jisik_prepare`/`jisik_save`. 화면 덤프는 데이터 폴더 `recon-map/l2/EDE26A.*`, `recon-map/l3/EDE26U-*`.

- **A계열 진입 튕김**: 직접 URL이 셸 홈(`/NUWIN/`)으로 튕김 → CAC27G 경유 후 재시도로 복구(14차와 같은 패턴). `recon-l2.js`에 `via`·`marker` 옵션 추가.
- 목록 화면 EDE26A: 본인 인적사항(읽기 전용) + `#CP1_ExToolBar1_New`. **첫 클릭은 본인 신고 목록 조회**(버튼 글자가 [발명신고]→[추가]로 바뀜), **두 번째 클릭이 새 창** `EDE26U.aspx?rowstate=C&...&gubun=H`. 목록 행 앵커는 `pop('EDE26U.aspx?rowstate=U&shincheong_no=…')` 새 창.
- 신고 폼 EDE26U 탭: 기본정보(`CP1_btnTab1`)·발명자정보(`Tab2`)·연구정보(`Tab3`) — **2·3은 저장 전 disabled**. 저장된 건은 진행사항(`Tab4`)·패밀리특허(`Tab5`)도 있음.
- 기본정보 주요 칸: 발명신고배경 체크 `CP1_chk{Gugchaeg,Gaein,Nonmun,Daeeung,Mingan,BackGita}Yn`, 연구정보 라디오 `CP1_rbtnYeongujeongboYn_0/1`, 명칭 `CP1_txtKorNm`/`CP1_txtEngNm`(textarea), 신고구분 `CP1_ddlGisulGb`(특허 R75010 … **프로그램 R75050**), 분야 `CP1_ddlShingisulGb`, 출원인 `CP1_txtChulwonin`(disabled, 기본값 "울산대학교 산학협력단"), 산업기술분류 `CP1_ddlTech{Dae,Jung,So}Cd`, NTB `CP1_ddl{Daebunlyu,Jungbunlyu,Gaebal}Gb`, TRL `CP1_ddlSaneobGb`·`CP1_ddlTRLGb`, 출원희망국 `CP1_chk{Kor,Usa,Jpn,Cna,Eu,Gita}`, 비용구분 `CP1_ddlJaewonGb`, 교내지원기관 `CP1_btnSosogCd` → `PopSosogSearch.aspx`(CPop 표준: `CP1_txtKeyword`+`CP1_tbarBtn_Search`, 결과 `CP1_grdView` 행 앵커), 기술요약 `CP1_txtYoyag`, 기술소개서 `CP1_AAA26U1_ffdUploadFile`(일반 file input, 폼이 multipart라 [저장] 때 함께 전송).
- **postback 칸**: `ddlTechDaeCd`·`ddlTechJungCd`·`ddlDaebunlyuGb`·`ddlJaewonGb`·`chkBackGitaYn`·`chkGita` — 선택하면 화면이 다시 그려진다. postback 칸을 먼저 고르고 글·첨부는 마지막에 넣는다.
- 클라이언트 검증 `chkValue()`: 연구정보 여부, 발명명칭, 출원인(200바이트 이하), 출원희망국, 교내지원기관, 기술요약 → confirm "저장하시겠습니까?".
- **서버 검증: 기술소개서 파일 필수** — 첨부 없이 저장하면 alert "기술소개서 파일을 등록해주세요."(클라이언트 검사는 주석 처리돼 있어 서버에서만 걸림). 신고 화면 안내상 기술소개서는 자유 형식(논문·발표자료 등).
- 버튼: [저장] `CP1_btnSave` · **[발명신고] `CP1_btnSingo` = 제출 — 자동화 금지(ADR-0006)** · [신고취소] `CP1_btnCancel` · [삭제] `CP1_btnDelete`(confirm) · 저장 후 [발명신고서인쇄] `CP1_btnPrint`.
- 발명자정보 탭(저장된 건): 그리드 `CP1_grdView`(구분·성명·주민번호·지분·소속…), 입력 `CP1_ddlGyonaeeoGb`(교내 R76010/교외), `CP1_txtJibun`, 사번 검색 `btnSabeon` → `PopSabeonSearch14.aspx`. 탭 chkValue: 상태가 `C03001`·`C03004`가 아니면 "신청/접수된 건은 저장할 수 없습니다".
- 연구정보 탭(저장된 건): 그리드 과제번호·과제명·연구기간·연구비·지원기관·기여율, 과제 검색 `CP1_btnGwajeCd` → `PopYeonGuSearch.aspx`(교내 과제번호로 검색), `CP1_txtGiyeoRate` 등.
- 첫 실저장(2026-11-15, 사용자 승인): 기본정보 [저장] → alert "기본정보가 저장되었습니다.(공개정보파일은 등록되지 않았으니…)" → 신청번호 발급, 목록 진행상태 **'작성중'**. 관리번호는 저장 직후 'PA-'만(접수 때 발급으로 보임).
- '작성' 건 툴바: 발명자정보 `CP1_tbarBtn_New`(추가)·`CP1_tbarBtn_Save`·`CP1_tbarBtn_Delete`, 연구정보 `CP1_tbarBtn_Save`(chkValue)·`CP1_tbarBtn_Delete`. 연구정보 탭 버튼은 `chkMove()` — 발명자 행이 없으면 이동 불가.
- **발명자 검색 팝업 `PopSabeonSearch14`는 성명으로만 찾아진다**(사번 검색 0건). 동명이인이 많아 사번 칸이 같은 행을 고른다. 선택하면 사번·성명·소속·주소·전화·휴대폰·메일이 채워진다(탭 chkValue가 소속·전화·메일 필수). 저장 → alert "저장 되었습니다.".
- **연구과제 팝업 `PopYeonGuSearch`는 과제명으로만 찾아진다**(교내 과제번호 검색 0건, 직접 URL 진입은 튕김). 같은 과제가 연차별로 여러 행(예: 2025-xxxx, 2026-xxxx)이라 과제번호가 같은 행을 고른다. 선택하면 과제번호·과제명·연구기간·사업명·지원기관·연구비가 채워진다.
- **연구정보 서버 검증: 주관기관 필수** — 비우면 alert "오류 : 주관기관 항목은 필수입력 항목입니다." 부처명·정부과제번호·참여기업은 선택(이전 신고 관례대로 넣음).

### 예산대비집행실적조회(G) [CCF004] — L3 (2026-11-20, 읽기 전용)
- 경로: 일반행정 > 예산관리 > 예산집행관리 > 예산대비집행실적조회(G) — `/GUWIN/GEFF/GBUDG/F/CCF004.aspx?…pid=CFCCF004`. 진입 전 레거시 SSO 쿠키 대기(CCD005와 같음). 예산부서는 신분으로 고정(비활성 칸).
- **결과 그리드가 없다 — "조회"는 인쇄 버튼이다**(사용자 확인). 학부 예산 = [인쇄(산출근거별) 원단위](리포트 `CCF004_P_02`), 다른 부서에서 받은 예산 = [인쇄(예산집행부서등록현황)](`CCF004_P_03`). 숨은 [조회](`#CP1_myButton2`, display:none)는 쓰지 않는다.
- 인쇄 버튼 → 새 창 UbiReport HTML 뷰어(`ubireport.ulsan.ac.kr:8080/Report_Frame.jsp`). 셀은 `div.textitem`(절대 좌표), 쪽은 `UbiHTMLViewer_previewpage_N`, 쪽 이동은 숨은 `#UbiHTMLViewerPageOption_N`(click). 넘긴 쪽은 DOM에 누적된다.
- 한 산출근거 = 2줄 묶음(윗줄 회계·수지·국책재원·단위사업코드·예산구분·계정과목·적요·예산·추산·잔액 / 아랫줄 사업·단위사업명·세목·집행률). 실측 149행 전부 예산 − 추산 = 잔액.
- P_03은 **쪽마다 준 부서(예산부서명)가 다르다**(머리 "예산부서명 : (코드) 이름").
- 추산금액 링크 = `reportOpen("GEFF/BUDG/","CCF03P_01_12","연도,예산부서,회계,사업,…,산출근거키,산출번호")` → 추산내역(순번·결의서/구매요구번호(연번)·적요·추산일자·추산금액·합계). 도구는 리포트가 준 파라미터로만 연다.
- 구현: `automation/lib/jiphaeng.js`(파서는 순수 함수 — `test/jiphaeng.test.js`), CLI `automation/jiphaeng.js`, MCP `budget_status`·`budget_usage`.
- 미확인: 추산에 '작성' 상태 품의가 들어가는지, 산학연구 KBF004도 같은 리포트인지.
- **2026-12-07 재확인 — 리포트가 SVG로 바뀜**(11-25 무렵부터, div.textitem 0개): 쪽마다 `#UbiHTMLViewer_preview_N > svg`, 글자는 `<text>`(글자 상자 — 숫자 오른쪽 맞춤, 긴 적요는 두 줄로 나뉘고 줄 수에 따라 세로 가운데 위치가 달라짐), 머리행 칸은 `<rect>`(열 x 범위로 씀), 추산금액 링크는 금액 칸 위 `<rect onclick="reportOpen(...)">`. 쪽 목록을 누르면 앞 쪽 svg가 남고 다음 몇 쪽을 미리 그린다. 추산내역 머리는 한 글자씩(「순」「번」, 「추」「산」「일」「자」) 그려진다. 행 기준은 원단위 = 예산구분 칸, 추산내역 = 순번 칸(둘 다 한 줄·세로 가운데). `lib/jiphaeng.js`의 parseStatusSvg·parseUsageSvg — 실측 147행·8쪽 14초, 산출근거별 예산·추산·잔액이 엑셀다운과 147/147 일치, 추산내역 9건 합계 = 리포트 합계.

### 예산신청(G) [CCB010] — L3 (2026-11-26, 읽기 전용)
- 경로: 일반행정 > 예산관리 > 예산요구관리 > 예산신청(G) — `/GUWIN/GEFF/GBUDG/B/CCB010.aspx?…pid=CBCCB010`. 직접 goto는 GUWIN Default.aspx로 한 번 튕긴다 → `gotoLegacy(…, '#CP1_btnRetrieve')`. 예산부서는 신분으로 고정. 기본 회계년도는 올해 — 다음 연도 본예산은 `txthoegye_yy.SetText(연도)` 후 [조회].
- 조회 조건: `ddlYesanJageob_gb`(H05101 본예산 / H05201~H05401 추경1~3차) · `ddlsuji_gb`(H01001 수입/H01002 지출) · `ddlhoegye_gb`(H02004 등록금/H02005 비등록금/H02006 국연사/H02007 기타) · `ddlYesanGubun`(H04001 일반/H04003 이월/H04004 수입대체/H04005 배정/H04006 일괄배정). 화면 위에 "예산작업기간"이 표시된다.
- 탭 3개(`setTab`): 예산신청(그리드) · 예산요구현황(회계×예산구분 합계 + **[전자결재]** `#CP1_YesanYoguPanel_jeonjaGyeoljae`) · 인쇄(`CCB010_P` 예산신청서 리포트).
- 그리드 열: 예산요구번호·단위사업·사업·수지·계정·세목·예산구분·국책재원·신청금액·전년도 예산/집행 + 숨김 gyejeong_cd(7자리)·hoegye_gb·yesan_gb·jaewon_gb·suji_gb. 행 = `go_CCB010_1(i)`(수정 모드), [추가] = `go_CCB010_1(-100)`. **예산구분이 '전체'면 [추가]가 dxAlert로 막힌다.** 함수가 async(await dxAlert)라 `page.evaluate`로 직접 부르면 알림에서 멈춤 → `setTimeout`으로 호출.
- 모달 = 같은 페이지 iframe `#iframePopUp`. 일반·배정·일괄배정 → `CCB010_1.aspx`(예산신청산출근거), 수입대체·이월 → `CCB010_2.aspx`(미정찰). 헤더 X(`.modal__header-close`)는 부모 [조회] 재실행 — 헤드리스에서 iframe에 가려 클릭이 끝나지 않은 적 있음.
- CCB010_1 머리: 수지·회계 · 계정과목(`GyejeongGwamogCdSearch` 돋보기 → 세목 자동) · 단위사업(`DanwiSaeobSearch`, 배정은 A01) · 예산구분(부모 값, 비활성) · 국책재원 · 사업코드(기본 00 공통, `SaeobCdSearch`) · [조회]. 그리드 열: 일련번호·**적요**·산출근거번호(000 신규/기존, `go_SanchulGeungeoSearch`)·**산출근거(원단위, `calculate_sanchulGeungeo`)**·금액·전년도 금액·**증감사유**·**발전계획 부문(필수, 01~05)**·전략/실행/세부과제. 버튼 [추가] `addNewRow2` · [취소] `revertRow` · [저장] `SaveGridCmd(gridView)` · [삭제].
- **ADR-0006 경계**: 자동화는 산출근거 [저장]('작성중')까지. 예산요구현황의 [전자결재](예산신청서 상신)는 사람.
- 테스트 저장(2026-11-26, 승인 후 1회): [추가] 창 → 계정(`CCPopYesanGyejeongSearch01.aspx` 팝업, 반환은 `setComponentValue('Gyejeong', {mog_cd, gyejeong_nm0, semog_cd, gyejeong_nm})`)·단위사업(`setComponentValue('Danwi', …)`) → 창 [조회](머리 칸이 readOnly가 돼야 `addNewRow2` 허용) → [추가] → 적요·산출근거·증감사유 입력, 산출근거번호는 `setComponentValue('SanchulGeungeo', {rowIndex, sanchulgeungeo_no:'000', jeogyo:'신규'})`, 부문 `SetCellValue(ri,'bumun_cd','01000000')` → [저장](`gridView.UpdateEdit()`) → ex-popup "저장 하시겠습니까?" [예] → "추가 1건 정상 처리 되었습니다". 산출근거 수식은 `*` 허용(`getCalculate`가 숫자·`+-*/().`만 남겨 계산). 같은 계정·세목 줄이 없으면 새 예산요구번호가 생긴다.
- ⚠️ **산출근거 창의 [삭제](`#CP1_btnDel`)는 자동화 금지.** 테스트 줄 1건을 골라 지웠는데("삭제 1건 정상 처리") 같은 연도·부서의 **다른 예산요구 줄까지 사라졌다**(창의 예산요구번호 라벨이 빈 상태 — 일련번호만으로 지워진 것으로 추정). 삭제가 필요하면 부모 그리드에서 줄 수를 기록·대조하며 1건씩(미검증), 원칙적으로 사람이 한다. Playwright 클릭은 모달 겹침으로 타임아웃 — `setTimeout(()=>btn.click())`.
- 미확인: 같은 계정·세목 줄이 이미 있을 때 [추가]가 기존 예산요구번호에 붙는지, 부모 [삭제]의 범위.

### 예산신청(G) [CCB010] — 조회 도구 budget_request 실증 (2026-11-26, 읽기 전용)
- URL `/GUWIN/GEFF/GBUDG/B/CCB010.aspx?&UWIN_CD=H&SYSTEM_CD=C&seq=1&pid=CBCCB010&IS_ADMIN=1` (CCD005·CCF004 패턴으로 추정 → 진입 확인). GUWIN이라 `.UWINAuthCookie` 생긴 뒤 진입.
- 조회조건 클라이언트 객체: `txthoegye_yy`·`txtYesanSosogCd`/`Nm`·`ddlYesanJageob_gb`(본예산/추경1~3차)·`ddlsuji_gb`·`ddlhoegye_gb`·`ddlYesanGubun`(일반·이월·수입대체·배정·일괄배정), `lblYeSanTerm`(작업기간). [조회] `#CP1_btnRetrieve`(포스트백). **처음 열면 회계년도가 올해** — 다음 학년도 본예산은 연도를 바꿔 조회해야 한다.
- 탭: `#CP1_tabYesanSincheong`(그리드) · `#CP1_tabYesanYoGu`(회계×예산구분 수입/지출 표 + "전자결재 등록되었습니다…" 상태 문구) · `#CP1_tabYesanPrint`(인쇄).
- 그리드 `#CP1_YesanSincheongPanel_gridView`: 행 = 예산요구번호(단위사업·계정·세목·예산구분 합계, **학부 전체 합산이라 전공 적요가 없다**). 첫 DXDataRow는 빈 편집 행. 요구번호 셀(SEClick)은 편집 진입이라 누르지 않는다.
- 인쇄 탭 `#btnPrint`(ShowReport) → 새 창 UbiReport `GEFF/GBUDG/CCB010_P.jrf` "예산신청서": 적요·산출근거·신청금액. **CCF004와 달리 div.textitem이 아니라 SVG `<text>`로 그린다** — 쪽마다 svg 하나, 쪽 이동 `#UbiHTMLViewerPageOption_N`(이동할 때마다 svg가 하나씩 늘어남), 마지막 쪽에 수입합계·지출합계. 열은 고정 x 범위로 나누고 합계 대조로 양식 변경을 잡는다(`lib/yesansincheong.js`).
- 실증: 2027 본예산 학부 리포트 7쪽 82행, 행 합계 = 리포트 합계 = 화면 합계 일치. 도구 `budget_request`, CLI `automation/yesansincheong.js`.

### 셸 메뉴 API · 내 업무 지도 (2026-12-10)
- `GET /nuwin/api/system/menu/get` 응답 형식이 바뀌었다: 예전 `result[].jsonData`(트리 JSON 문자열) → **평평한 목록** `result[]` = `{programId, programNm, programUrl, pathLocation, systemNm, menuType, sabeon, ip, …}`. `lib/menumap.js collectPrograms`가 두 형식을 다 읽고 사번·IP 칸은 버린다. (옛 형식만 읽던 L1은 메뉴 0개가 됐을 것)
- 신분을 바꿀 때마다 셸이 메뉴 API를 다시 부른다 → 신분별 메뉴를 화면 방문 없이 받는다. 이 계정은 4개 신분 모두 764개로 같았다(계정에 따라 다를 수 있음).
- 신분별 예산부서 = 품의 원클릭예산 팝업의 `#CP1_ddlYesanSosogCd` 옵션. 신분에 따라 4개·1개·0개(빈 드롭다운)로 다르다. 로그인·전환 직후 첫 진입은 튕길 수 있어 3회 재시도.

### 미확인 (다음 정찰 대상)
- CAC27S 신청 폼의 탭 2~4(출장자·출장예산·출장정산) 필드 구조 (L3에서 탭 전환하며 확보)
- CUC002 항목·관전용 신청 가능 기간의 실제 통제 지점(저장은 9월 하순에도 통과 — 승인 단계 통제로 추정)
- CDB29U_02에서 라인 저장 시 지출결의서 행 생성 및 결의서 상태 흐름 (이번엔 라인 저장 없이 종료)
- 직접 URL 진입 불안정의 정확한 조건 (셸 활성 시스템 상태 가설 검증)

### 그룹웨어 메일·부서수신함·공람 — L3 (2026-11-20, 읽기 전용)

- **세션**: UWIN 세션 파일만으로는 그룹웨어에 못 들어간다 — `gw.ulsan.ac.kr/ezPortal/Main/IndexPortal`이 잠깐 보였다가 SSO 폼(`agentId=26`)으로 튕긴다. 같은 SSO(키체인/수동)로 한 번 더 통과하면 된다(`ensureGroupware`). 포털 URL만으로 진입 판정하면 안 되고 `PortalLayout` 프레임이 붙어야 진입. 그룹웨어 로그인 후에도 UWIN 세션은 유지된다(같은 브라우저에서 왕복 확인).
- **전자결재 메인**: `/ezapprovalg/main/indexapproval` (`/ezApprovalG/main/index`는 빈 화면). 좌측 문서함 `convMain(listType)`: 결재할문서 1 · 기안한문서 2 · 결재진행문서 3 · **부서수신함 4** · 부서수신함_키워드 44 · 임시보관함 21 · **공람할문서 99** · **공람한문서 10** · 지정목록 91 · 대외문서함 92 · 출장신청함 93.
- **목록 API** (XML POST, 화면과 같은 본문):
  - 부서수신함: `/ezApprovalG/aspx/getReceivedDocList` — `pUserID`·`pDeptID`(7자리)·`pSusinManagerFlag`(admin|user)·`pDocState=all`·`pPageSize`·`pPageNum`·`SearchQuery`(APRSTARTDATE~APRENDDATE, 화면 기본 1년)·`ListTypeValue=4`. 열: DocTitle·DocState(수신)·**AprState(도착=미접수·배부·회송…)**·SentDeptName·ReceivedDeptName·ProcessDate·FormName.
  - 공람: `/ezApprovalG/aspx/getaprdoclist` — `pListTypeName`(99|10)·`pUserDeptID`·`companyID`. 열: DocTitle·WriterDeptName·WriterName·EndDate·FunctionType(승인 등).
  - 응답 `DOCLIST > TOTALCNT`, `HEADERS > HEADER(NAME, COLNAME)`, `ROWS > ROW > CELL(VALUE)`; 첫 CELL에 `DATA1`=문서ID, `DATA3`=본문 hwp 경로.
  - 파라미터 출처: `AprDocList?listType=4` HTML의 `arr_listuserinfo` — [1] 사용자ID, [4] 부서코드(7자리), [5] 부서명, [10] 수발신담당(YES→admin), `companyID`. **HTML을 fetch로 받기만 한다** — 목록 화면을 띄우면 첫 행을 자동 선택해 `GongRamDocInfo`·`GetLineList`를 부른다.
  - 부서는 그룹웨어의 현재 부서로 정해진다(겸직 전환은 그룹웨어 화면에서 사람이).
- **메일**: 폴더 트리는 `/ezemail/main/indexemail` HTML의 `<node caption fullcaption href>`(`_INBOX`·`_SENT`·`_DRAFT`·`_DELETE`·`_JUNK`, 사용자 폴더는 `_NONE`). 목록 `POST /ezEmail/Remote/GetMailList`(`FOLDERID`, `START`·`END`) → `<response>`: sender·senderemail·title·receivedt·read(1/0)·attach·importance. 목록만 읽으면 읽음 표시 불변. 본문 경로는 아래 "본문 열기 정찰".
- **경계**: 접수·배부·공람 확인·결재·상신 조작 없음. 문서·메일 본문 열기는 상태 변화(열람일시·읽음·공람 완료) 확인 전까지 구현하지 않는다.
- 구현: `automation/lib/groupware.js`, CLI `automation/groupware.js`(`--mail`·`--read N`·`--docs`), MCP `gw_mail`·`gw_mail_read`·`gw_docs`. `gw_mail_read`(v0.3.18): 원래 안 읽은 메일은 열고 나서 안 읽음으로 되돌린다(기본). 안 읽은 교내 발신 메일은 `confirmReceipt` 없이는 열지 않는다(수신확인 보호). 공문 본문·첨부는 v0.3.19 `gw_records`·`gw_record_read`(CLI `--records`·`--record <문서ID> --title <일부>`) — 기록물등록대장에서만, 뷰어를 열어 열람이력이 1건 늘어난 것을 확인한 뒤에만 `DownloadAttach`로 받는다. 받은 파일은 데이터 폴더 `gw-docs/<문서ID>/`(0600)에 두고, 텍스트 변환은 로컬 `kordoc` CLI(`UWIN_KORDOC_BIN` 또는 PATH)로 한다 — 없으면 파일만 받는다. 보안결재·분리등록 첨부 기록물·HWP 아닌 본문은 열지 않는다.

#### 본문 열기 정찰 (2026-11-21, 헤드리스, 이미 읽은 메일 1통·이미 공람한 문서만)

- **메일 본문 경로**: `GET /ezEmail/Main/MailRead?URL=<목록 href>` → HTML에 `g_url`(메시지ID)·폼 `form1`(`__RequestVerificationToken`) → 화면은 로드 시 `POST /ezEmail/Main/MailReadContent`(form-urlencoded: `iptURL`=g_url·`iSecurity`·`filename`·`regData`·`shareid`·토큰)를 `message` iframe으로 보낸다. 본문은 응답의 `#normalScreen`. 두 요청을 fetch로만 보내도 본문이 온다(스크립트 실행 불필요).
  - 이미 읽은 메일: 두 요청 후 목록 `read`·안 읽음 수 불변.
  - **안 읽은 메일(2026-11-21, 외부 발신 1통, 사용자 지정)**: **`GET MailRead`만으로 서버가 읽음 처리한다**(목록 read 0→1, 안 읽음 수 −1). 스크립트 실행·`MailReadContent`와 무관 — 즉 본문을 받으려면 읽음 처리를 피할 수 없다.
  - 복구: `POST /ezEmail/Remote/MailSetReadChange` 본문 `<DATA><ISREAD>TRUE</ISREAD><MESSAGEID>g_url</MESSAGEID></DATA>` → 응답 `OK`, 목록 read 1→0으로 돌아옴. **ISREAD 값이 뒤집혀 있다**: 화면 [안읽은상태] 버튼(`Read_StatusChange('U')`)이 TRUE를 보낸다.
  - `ReadCountCheck`는 외부 발신 메일에서 `"N"`, 교내 발신 메일에서 `"Y"`였다 — 교내 메일은 열람 시 수신확인(보낸 사람이 보는 읽은 시각)이 기록되는 것으로 보이며, **이 기록은 읽음 복구로 되돌아가지 않는다**(교내 메일 미시험).
- **공문(전자결재) 본문 경로**: 목록 더블클릭 → `openViewDocInfo()`(aprdoclist.js). 이 학교 문서는 전부 HWP라 `/ezApprovalG/ezWebHWP/ezViewAprWHWP?DocID&DocHref&OpinionFlag(DATA11)&docState(DATA12)&ListSusin(DATA4)&odoc(DATA2)&isOpinion&ListType`(비HWP는 `/ezApprovalG/Main/AprDocView`)를 팝업(`pPreviewMode=POP`)으로 연다.
  - 공람한문서함 문서를 실제 화면 흐름(목록 화면 + `openViewDocInfo()`)으로 열어도 **`/ezHome/Common/Warning` "열람 권한이 없습니다"**. fetch·referrer 지정·일반 Chrome UA 모두 같다(UA 문제 아님).
  - 원본 `DocHref`(`/Upload_ApprovalG/…/<DocID>.hwp`) 직접 GET은 404.
  - 열기 전후 `GetLineList`(결재선)·`ezLineInfo?pDocState=015`(공람 현황) 응답이 바이트 단위로 같았다. 쓰기성 POST는 차단(`get*` 외)해 두었고 시도된 것은 없었다. 열람 로그 함수 `setLogData`(`/myoffice/ezApprovalG/ezDocInfo/setLogData.aspx`)는 목록 화면에 실려 있지만 이 흐름에서 호출되지 않았다.
- **기록물등록대장(2026-11-21, 헤드리스, 사용자가 기안한 완료 문서 1건)** — 공문 본문·첨부를 받는 경로가 여기서 확인됐다.
  - 화면: 결재 메인 좌측 `#m01` → `Open_Func` → `DocManageMain('m01')` → `/ezApprovalG/ezCabinet/cabinetmain?sFlag=m01`(스크립트 `ezCabinet/ezCabinet.js`). (구)기록물등록대장(2023학년도 이전)은 `m90`.
  - 목록: `POST /ezApprovalG/ezCabinetAspx/API_GetRecordList`(`<PARAMETERS>` COMPANYID·PROCESSDEPTCODE(7자리)·USERID·TRANSFLAG·LISTFLAG·PAGESIZE·PAGENO…), 열 정의 `API_GetLVHearderInfo`. 행 `data1`=문서ID, `data2`=본문 경로(확장자 앞까지), `data6`=기록물등록번호, `data17`=제목, `data14`=보안결재 기한(값이 있으면 비밀번호 확인).
  - 보기: 행 더블클릭 → `ViewDoc_onclick` → 권한 조회(`API_ISCabCharger`·`CheckViewAprLineUser`) → 팝업 `/ezApprovalG/ezWebHWP/ezViewEndWHWP?DocID&DocHref&formID&PAGETYPE=POPUP`. 공람한문서와 달리 **열람 권한 오류 없이 열린다**. 뷰어는 웹한글(`hwp.ulsan.ac.kr:8443/webhwpctrl/openurl`)에 `url=…/ezHome/Common/DownloadAttach?filepath=<본문.hwp>`를 넘겨 그린다.
  - **본문 원본**: `GET /ezHome/Common/DownloadAttach?filepath=<data2>hwp` → HWP5(OLE) 파일. 로컬 파서(kordoc)로 표·본문 텍스트가 온전히 나온다. (`/Upload_ApprovalG/…` 직접 GET은 404.)
  - **첨부**: 하단 [첨부] 탭(`Attach_onclick` → `POST /ezApprovalG/aspx/GetTotalAttachInfo` `<DocID>`·`<Mode>END`) → 행 `data1`=파일 경로, `data5`=파일명, `data7`=크기. 받기는 같은 `GET /ezHome/Common/DownloadAttach?filepath=<data1>`(크기 일치 확인). `ezCommon_InterFace?TYPE=APPROVALG…`는 404.
  - 쓰기성 POST는 `get*`·`API_Get*`·`API_IS*`·`Check*` 외에는 차단했다. 차단된 것은 웹한글 `openurl`과 `ezLineAspx/AprDeptRequest` 두 가지뿐(보기 화면은 떴다). 열람이력 저장 `ezCabinet/aspx/API_SaveRecReadHist`는 이 흐름에서 호출되지 않았다(클라이언트 코드에 호출부 없음).
  - **열람이력(2026-11-21 확인)**: 조회 `POST /ezApprovalG/ezCabinetAspx/API_GetRecReadHistory` `<PARAMETERS><DOCID/><COMPANYID/><LANGTYPE>1</LANGTYPE></PARAMETERS>` → DOCLIST 형식(열람시간 READDATE·열람자·부서명·직위). 화면은 기록물등록대장 [열람이력](`btnViewRecReadHist_onclick` → 팝업 `ViewRecReadHistory`).
    - **뷰어 팝업(`ezViewEndWHWP`)을 여는 순간 서버가 열람이력 1건을 남긴다**(본인 이름, 뷰어를 연 시각). 목록 조회·행 선택·첨부 탭·`GetLineList`는 남기지 않았다.
    - **`DownloadAttach`로 본문 HWP·첨부를 받은 것은 열람이력에 남지 않았다**(뷰어 1회분 1건만 있음). 즉 직접 받기는 기록물 열람 감사 기록을 건너뛴다 — 공공기록물 열람 기록 취지상 자동화가 이 경로만 쓰면 안 된다. 도구로 만들 때는 뷰어 페이지를 한 번 GET해 이력을 정상적으로 남긴 뒤 원본을 받는다.
  - **부서수신함 문서는 미시험.** 수발신담당(admin)이 "도착" 문서를 더블클릭하면 `OpenReceiveDraftUI`(접수 화면)가 열린다 — 자동화에서 절대 부르지 않는다. 배부·회송된 건만 `openViewDocInfo`로 보기 화면이 열린다.

## 진행 상태

- 2026-08-24: 프로토타입(정찰) 완료 — Playwright 자동화 가능 확정. 다음: 그릴링(요구사항 상세화) 후 스펙·티켓 작성.
- 2026-08-24: 티켓 01 완료 — `package.json` + `automation/lib/uwin.js`(부트스트랩·세션 재사용·재로그인·dialog 핸들러·실패 헬퍼) + `automation/auth.js`. 검증: 무세션 로그인 6.4초 / 세션 재사용 0.5초.
- 2026-08-24: 티켓 02 완료 — `switchIdentity`/`getCurrentIdentity` + `auth.js --dept`. 검증: 90003→90001→90003 실전환 + 재호출 생략. 겸직 4종 코드 전체 확정.
- 2026-08-25: 티켓 03 완료 — `automation/budget.js --dept`. 검증: 90003 = 151행(1314-01-001 = 5,080,000 일치), 90005 = 예산부서 드롭다운 전환 후 4행. 저장 없음(읽기 전용).
- 2026-08-25: 티켓 04 완료 — `automation/somopum.js --json/--delete`. 검증: 테스트 품의 저장(2026B0XXXXX, 수신부서 검증 오류 자동 처리) → 삭제 → 재조회 0건 왕복 성공. 전자결재 코드 없음(ADR-0001).
- 2026-08-25: 티켓 05 완료 — `.claude/skills/pumui/SKILL.md` (판단 계층). 드라이런에서 "재료비" 단순 매칭이 76건임을 확인, 세목명 우선·후보 상한·내부거래(null accountCode) 제외 규칙 반영. 신규 세션 트리거 검증은 사용자 몫.
- 2026-08-25: 티켓 06 완료 — E2E 리허설([rehearsal-v1.md](rehearsal-v1.md)). 수용 기준 5항목 체크, 자연어 한 줄 → 확정 → 저장(2026B0XXXXX) → 삭제 왕복 실연. **v1(소모품비 트레이서 불릿) 완료.**
- 2026-08-25: MCP 확장 — pumui_list/pumui_read/alias/ref_search 도구, 설정화(config.json: receiveDept·별칭·결재선 자리, 겸직 목록 동적 검증). ADR-0003(결재 준비 경계). 참고자료 수집(행정실무 참고서 50페이지).
- 2026-08-25: v2 완료 — 정형 5종 확장(automation/lib/jeonghyeong.js + pumui.js, somopum.js는 별칭). 회의비(헤디드)·기념품비 저장→삭제 왕복 검증. 스킬 6종 지원으로 갱신. --headed 관찰 모드(slowMo).
- 2026-09-21: 예산전용 애드온 검증 — 항목전용(4223-01→4224-09)·관전용(4323-09→4238-05) 각 10,000원 저장→목록 확인→삭제 왕복 성공, 예산 원상복구 확인. `lib/jeonyong.js`의 조회 직후 '로딩중' 상태를 0행으로 읽던 버그 수정(waitGridLoaded). CUC002 L2·L3 정찰 완료(위 절).
- 2026-12-07: 예산전용 한 신청에 **전출 세목 여러 개** 실증 — 첫 전출 저장 후 신청 탭 `CP1_sincheongPage_btnjeonchul`을 다시 누르면 같은 신청번호에 추가된다(세목전용 4223-09 −5,000 + 4223-01 −5,000 → 4223-03 +10,000, [테스트] 저장→목록 1건 3행→삭제, 이어 실건 저장). 같은 부서의 과거 항목전용 0024도 한 신청에 세목 3개. `jeonyong_prepare`의 `from`이 배열을 받는다. 전출 저장 알림의 "추가 N건"은 전출 세목의 행 수가 아니다(13·7건으로 나와도 목록·금액은 정상).

**SDB001 교과과정등록 구조 확정** (2026-11-25, 대학원 교학조교 계정·학과 신분, `automation/lib/gyogwa.js`):

- 경로: 글로컬학사행정 > 교과과정 > 교과과정관리 > 교과과정등록 `/GUWIN/SCFF/SCURM/B/SDB001.aspx?&UWIN_CD=H&SYSTEM_CD=S&seq=1&pid=DBSDB001&IS_ADMIN=1`. 메뉴는 대학원 학과 신분에서 보인다.
- **GUWIN 인증 게이트**: 셸의 `.UWINAuthCookie`가 생긴 뒤 진입해야 한다. CLI 파일 세션을 이어 쓰면 핸드셰이크가 다시 일어나지 않아 `GUWIN/Default.aspx?ReturnUrl=`로 계속 튕김 → 쿠키를 지우고 새로 로그인하면 해결.
- 목록: 년도 `CP1_txtYy`, 관리소속 `CP1_sosog_cd`(Tab → 소속코드조회 iframe `SosogSearch.aspx?component=sosog_cd`, 코드 셀 클릭), [조회] `CP1_btnRetrieve`, 그리드 `gridView`(DevExpress, 50행/페이지 — `GotoPage`). 열: 순번·과목번호·교과목명·학기·학년·이수구분·ABEEK·과정구분(석사/박사/통합)·학점·이론·실습·학습성과·KQI·복수·상태(작성/승인)·선택.
- 하단 [신청] `CP1_btnJeobsu` · [신청취소] `CP1_btnBanlyeo` · **[삭제] `CP1_btnSeungin`**(id와 달리 삭제). 자동화는 [신청]을 누르지 않는다.
- [추가] `CP1_btnAdd` → **jQuery 모달 `div.modal > iframe#iframePopUp`**(`SDB001_01.aspx?yy=&daehag_cd=&hagbu_cd=&sosog_cd=<관리소속>&rowstate=U`), 닫기 `a.modal__header-close`.
  - 검색: `CP1_ddlDaehagGb`(학부/대학원) · `CP1_ddlGb`(과목명/과목코드) · `CP1_txtGwamogNm` → `CP1_btnRetrieve` → 과목번호 **링크**(go_RetrieveSebu) 클릭으로 선택(행 클릭은 무반응).
  - 입력: `CP1_txtHaggi`(학기) · `CP1_txtHagnyeon`(학기차 0) · `CP1_ddlGwajeongGb`(C01310 석사/C01410 박사/C01420 석박사통합) · `CP1_ddlIsuGb`(C61001 전공, C61009 복수전공 …) · `CP1_ddlGanguisilGb`(선택 후 비워짐 → 일반강의실 지정) · `CP1_ddlJuyaGb` · `CP1_ddlJeongong_gb`(대학원 전공분야, C9G003 전공) · 개설소속 `CP1_sosog_cd1`+`#SosogSearch1` · 주관학부 `CP1_sosog_cd2`+`#SosogSearch2`. 강좌유형은 과목 정보로 고정(비활성).
  - 주관학부 팝업은 목록이 비어 뜬다 → [소속코드] 라디오 · `CP1_txtSearch` · `CP1_btnSearch` 후 코드 셀 클릭.
  - [저장] `CP1_btnSave` → **화면 안 모달**(네이티브 dialog 아님) "저장 하시겠습니까?" [예] → "자료를 저장하였습니다." [확인]. 목록 상태 '작성'.
- 기존 행 상세 `SDB001_03.aspx?yy=&haggi=&gwamog_cd=&daehag_gb=C57002&daehag_cd=&hagbu_cd=&sosog_cd=&hagnyeon=0&rowstate=U` — 주소로 직접 열람 가능(저장·삭제 버튼 있음, 읽기만 사용). 전공분야 칸은 상세에 없다.
- 삭제 왕복 실증: 목록 체크 → [삭제] → 목록에서 사라짐 확인.
- **그리드 함정**: [조회]를 다시 눌러도 `gridView`는 직전 페이지에 머문다 → 현재 페이지를 첫 페이지로 세면 행이 빠지고 겹친다(130행이 106·110행으로 읽힘). `GotoPage(0)`부터 차례로 읽을 것. 필터(`AutoFilterByColumn(1, 과목코드)`) 해제 직후도 마찬가지라 삭제 후 확인은 화면을 새로 열어 센다.
- 여러 페이지 목록의 삭제: 과목번호 필터로 해당 과목 행만 남긴 뒤 학기·과정이 맞는 행 하나만 체크 → [삭제]. 한 건씩.
