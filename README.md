# UWIN MCP — 말로 하는 UWIN 업무 자동화

> 배포판 v1.0.0-beta.20 · Windows · macOS · Linux · 공유판(베타)

![UWIN MCP 실행 예시 — Claude Code에 말로 품의를 요청하면 예산을 확인하고 확정 요약을 보여 준 뒤, 승인하면 UWIN 화면이 열려 자동으로 입력·저장된다(가상 화면·가상 데이터)](docs/uwin-mcp-demo.gif)

*위 그림은 실제 화면을 단순화한 예시이며, 들어 있는 값은 모두 가상입니다.*

**▶ [모션그래픽으로 함께 보는 1분 소개](https://dongjukim-79.github.io/uwin-mcp-dist/intro.html)** (남성 내레이션) · [MP4 영상](https://dongjukim-79.github.io/uwin-mcp-dist/uwin-mcp-intro.mp4)

**▶ [눌러 보며 배우는 발표자료](https://dongjukim-79.github.io/uwin-mcp-dist/slides.html)** (18장) · **▶ [5분 사용법 교육 영상](https://dongjukim-79.github.io/uwin-mcp-dist/training.html)**

<!-- family:start -->
<!-- cards -->
### 이런 도구도 만들었습니다

<p>
<a href="https://github.com/dongjukim-79/uou-rule-mcp"><img src="https://dongjukim-79.github.io/uou-design-md/assets/family/rule.png" width="270" alt="규정 조문을 바로 찾고 싶다면 — 울산대 규정 MCP"></a>
<a href="https://github.com/dongjukim-79/pseudonymizer-mcp"><img src="https://dongjukim-79.github.io/uou-design-md/assets/family/pseudo.png" width="270" alt="AI에 명단을 넣기 불안하다면 — 가명화 MCP"></a>
<a href="https://github.com/dongjukim-79/UOU_Event_Helper"><img src="https://dongjukim-79.github.io/uou-design-md/assets/family/event.png" width="270" alt="행사 서류가 산더미라면 — 행사의 여왕"></a>
<a href="https://github.com/dongjukim-79/uou-parking-helper"><img src="https://dongjukim-79.github.io/uou-design-md/assets/family/park.png" width="270" alt="행사 주차등록이 번거롭다면 — 주차등록 자동화 도우미"></a>
<a href="https://github.com/dongjukim-79/my-ai-secretary-guide"><img src="https://dongjukim-79.github.io/uou-design-md/assets/family/secretary.png" width="270" alt="내 일을 아는 비서가 필요하다면 — AI 비서 만들기"></a>
<a href="https://github.com/dongjukim-79/agent-cluster-kit"><img src="https://dongjukim-79.github.io/uou-design-md/assets/family/cluster.png" width="270" alt="여러 PC의 AI를 묶고 싶다면 — 에이전트 클러스터"></a>
<a href="https://github.com/dongjukim-79/uou-design-md"><img src="https://dongjukim-79.github.io/uou-design-md/assets/family/design.png" width="270" alt="문서를 학교답게 꾸미려면 — UOU 디자인 문법"></a>
<a href="#함께-만든-도구"><img src="https://dongjukim-79.github.io/uou-design-md/assets/family/all.png" width="270" alt="함께 만든 도구 전체 보기"></a>
</p>
<!-- family:end -->

## UWIN MCP란

울산대학교 UWIN ERP 업무를 **AI 앱에 말로 시키는** 도구입니다. Claude Code·Claude Desktop·Codex·Gemini CLI 같은 AI 앱에 연결하면, "다음 주 수요일 회의비 품의 올려줘"라고 말하는 것만으로 다음이 진행됩니다.

1. AI가 예산 잔액을 확인하고 **확정 요약**을 보여 줍니다.
2. 사용자가 승인하면, 이 PC의 자동화 브라우저가 **UWIN 화면을 열어 직접 입력하고 저장**합니다.
3. 저장은 **'작성' 상태까지**입니다. 전자결재·상신은 항상 사람이 UWIN에서 직접 합니다.
4. AI 앱으로 넘기는 결과에서 주민·외국인등록번호, 카드번호, 전화번호, 이메일 같은 **민감 정보는 가려서** 전달합니다.

들어 있는 업무 도구(기본 44종)는 바로 쓸 수 있는 **예시**입니다. 핵심은 각자 **내 업무 지도(L1)** 로 내 메뉴·소속·예산부서를 파악한 뒤, 필요한 자동화를 코딩 AI와 **직접 만들어** 같은 방식으로 말로 쓰는 것입니다. 그렇게 만든 도구는 동료와 나누고 제작자에게 보내 다음 배포판에 담아, **교직원이 함께 키워 갑니다**([함께 만들어 가는 UWIN MCP](#함께-만들어-가는-uwin-mcp)).

## 할 수 있는 일 (기본 도구)

| 업무 | 말로 하는 예 | 어디까지 |
|---|---|---|
| 내부품의(정형 6종·비정형) | "다음 주 수요일 학부 회의실에서 홍길동 외 5명, 1인 2만 원으로 회의비 품의 올려줘" · "지난번 그 다과비처럼" | 작성 저장·목록·읽기·삭제 |
| 예산 | "회의비 잔액 얼마야?" · "올해 집행률 보여줘" | 잔액·집행실적·예산신청 조회 |
| 예산전용신청 | "소모품비에서 회의비로 20만 원 옮겨줘" | 미요청 저장까지 |
| 출장신청 | "다음 주 부산 출장 신청해줘" | 출장작성 저장까지 |
| 출입권한신청 | "○○호 출입권한 신청해줘" | 작성 저장까지 |
| 지식재산권신고 | "발명신고 기본정보 저장해줘" | 기본정보 저장까지 |
| 교과과정등록 | "내년 교과목 등록해줘" | 교과목 저장까지([신청]은 사람) |
| 그룹웨어 | "부서수신함 보여줘" · "이 메일 읽어줘" | 목록 읽기, 요청한 메일 본문 |
| 참고자료 | "회의비 집행 기준이 뭐야?" | 예산 지침 검색 |
| 내 업무 지도 | "내 업무 지도 만들어줘" · "내 소속 알려줘" | 소속·메뉴·예산부서·화면 구조 |

## 내려받기

설치 파일은 **운영체제별 zip** 하나입니다. 받은 zip을 그대로 쓰세요(같은 폴더의 `.sha256`은 파일 확인용).

| 운영체제 | 파일 |
|---|---|
| Windows 10·11 | `UWIN-MCP-dist_v1.0.0-beta.20_windows.zip` |
| macOS | `UWIN-MCP-dist_v1.0.0-beta.20_mac.zip` |
| Linux(데스크톱) | `UWIN-MCP-dist_v1.0.0-beta.20_linux.zip` |

**필요한 것:** [Node.js](https://nodejs.org/ko) 20 이상(설치 파일이 확인합니다), 연결할 AI 앱 하나 이상, UWIN 계정(로그인은 창에서 본인이 직접).

## 설치

zip을 **아무 곳에나 풀고**(zip 안에서 바로 실행하지 마세요) 맨 위의 설치 파일을 실행합니다. 어디서 실행하든 **홈 폴더의 `UWIN-MCP`** 에 설치됩니다.


### Windows

1. 풀린 `UWIN-MCP` 폴더의 **`install-windows.bat`** 을 더블클릭합니다(경고 창이 뜨면 [실행]).
   - SmartScreen·스마트 앱 컨트롤이 막으면: 파일 속성 → **[차단 해제]**, 또는 폴더 주소창에 `cmd` 입력 → `install-windows.bat` 입력.
2. 설치 위치: `C:\Users\<이름>\UWIN-MCP`



### macOS

1. 터미널을 열고 `bash `(공백 포함)를 입력한 뒤, 풀린 폴더의 **`install-mac.command`** 를 끌어다 놓고 Enter(경고 없음, 권장).
   - 또는 더블클릭 → 막히면 시스템 설정 › 개인정보 보호 및 보안 › "그래도 열기".
2. 설치 위치: `~/UWIN-MCP`



### Linux

1. 터미널에서 풀린 폴더로 이동해 **`bash install-linux.sh`**.
2. 설치 위치: `~/UWIN-MCP`
   - 설치 확인이 "브라우저가 켜지지 않음"이라고 하면 `cd ~/UWIN-MCP` 후 `sudo npx playwright install-deps chromium`을 한 번 실행하고 설치 파일을 다시 실행합니다.
   - 로그인 창을 띄워야 하므로 **화면이 있는 데스크톱 세션**에서 쓰세요. 리눅스에서는 터미널 AI 도구(Claude Code·Codex·Gemini CLI)에 연결합니다.


설치 파일이 하는 일: **[1/5]** 설치 위치로 복사 → **[2/5]** 패키지 설치 → **[3/5]** 자동화 브라우저(Chromium) → **[4/5] 찾은 AI 앱에 자동 연결** → **[5/5]** 설치 확인(서버 응답·브라우저 실행). 끝나면 압축 푼 폴더는 지워도 됩니다(홈 폴더에 바로 풀어 그 폴더가 곧 설치 위치라면 지우지 마세요 — 설치 화면이 알려 줍니다).

### AI 앱 연결

설치 중에 PC에서 찾은 앱에 자동으로 연결합니다. Claude Desktop이 켜져 있으면 메뉴의 **종료(Quit)** 로 완전히 끈 뒤 Enter를 누르세요. 연결이 끝나면 **AI 앱을 다시 켜세요** — UWIN-MCP 도구가 보입니다.

| 쓰는 방식 | 앱 |
|---|---|
| 채팅 앱 | Claude Desktop |
| 터미널 | Claude Code · Codex · Gemini CLI |
| 내 PC의 모델(사양이 높은 PC) | LM Studio |


- **ChatGPT 계정 사용자는 Codex**(ChatGPT 계정으로 로그인하는 도구)에 연결하세요. ChatGPT 채팅 앱은 PC 안의 도구를 직접 연결하지 못합니다.
- 앱을 나중에 설치했다면 연결만 다시 합니다: 명령 프롬프트(cmd)에서 `node %USERPROFILE%\UWIN-MCP\scripts\connect-clients.mjs --auto``node ~/UWIN-MCP/scripts/connect-clients.mjs --auto``node ~/UWIN-MCP/scripts/connect-clients.mjs --auto`

## 처음 실행

1. AI 앱에 **"내 업무 지도 만들어줘"** 라고 합니다. 로그인 창이 뜨면 본인이 직접 로그인하세요(비밀번호는 저장되지 않습니다).
   - 앞의 몇 분 동안 소속(겸직)·신분별 메뉴·예산부서를 기록하고, 이어서 약 40분 동안 권한 안의 화면 구조를 읽습니다(결재·상신·승인 메뉴는 열지 않음, 끊기면 이어서).
2. **"내 소속이랑 예산부서 알려줘"** 로 확인합니다.
3. 업무를 말로 시킵니다. 예: "다음 주 수요일 학부 회의실에서 홍길동 외 5명, 1인 2만 원으로 회의비 품의 올려줘". **언제·어디서·누가·무엇을·얼마에** 다섯 가지를 함께 말하면 되묻는 일이 줄어듭니다(부서가 여럿이면 부서도 함께). 확정 요약을 보고 **승인하면** 저장됩니다.

UWIN 작업이 30분 없으면 자동 로그아웃되고, "로그아웃"이라고 말하면 즉시 로그아웃합니다.

## 내 업무 자동화 직접 만들기

설치 폴더(`UWIN-MCP`)에서 코딩 AI(Claude Code·Codex 등)를 열고 만듭니다. 규칙은 `AGENTS.md`, 만드는 법은 `custom/README.md`에 있습니다.

1. **화면 고르기** — 지도 보고서(`scan-report.md`)나 예시 도구 `my_menu_find`로 메뉴 경로와 프로그램 ID를 찾습니다.
2. **화면 구조 보기(L2)** — `node automation/recon-l2.js --screen <프로그램 ID>`(읽기 전용).
3. **코딩 AI에게 만들게 하기** — 예: "`custom/README.md`와 `AGENTS.md` 규칙대로 ○○ 화면을 다루는 `my_○○` 도구를 `custom/`에 만들어줘. 저장은 확정 요약(`_prepare`)·저장(`_save`) 두 개로 '작성' 상태까지만."
4. **시험** — "[테스트] 삭제예정" + 소액으로 저장 → 확인 → 삭제.
5. **AI 앱 다시 켜기** — `custom/`의 도구가 연결한 어느 앱에서나 말로 불립니다.

원래 파일(`automation/`·`mcp/`)은 고치지 말고 **`custom/`에 새 파일로** 만드세요. 업데이트 때 덮어써지지 않습니다.

## 업데이트

새 버전 zip을 아무 곳에나 풀고 **설치 파일만 다시 실행**하면 같은 위치에 덮어쓰고 AI 앱 연결도 다시 맞춥니다. `custom/`의 내 도구는 그대로 남습니다. 예전 판(beta.5 이하)에서 올라오면 설치 화면이 예전 폴더를 알려 주니, 거기서 직접 만든 파일을 `custom/`·`.claude/skills/`로 옮기세요.

## 안전 원칙

- **저장까지만** — 전자결재·상신·승인요청·제출은 항상 사람이 합니다.
- **확정 후 저장** — 저장·삭제 전에 확정 요약을 보여 주고 사용자의 명시적 승인을 받도록 되어 있습니다.
- **비밀번호 무저장** — 로그인은 창에서 본인이 직접 하며, 배포판에는 비밀번호를 저장하거나 자동 입력하는 기능이 없습니다.
- **민감 정보 가림** — AI 앱으로 넘기는 결과에서 주민·외국인등록번호, 카드번호, 전화번호, 이메일은 `[비공개]`로 가리고, 품의 상세의 참석자·지급대상은 보여 주지 않습니다. 이름·사번·금액·부서처럼 업무에 필요한 정보는 그대로 전달되며, 가림은 위험을 줄일 뿐 모든 개인정보를 걸러 내지는 못합니다.
- **사람 속도** — 클릭·입력 간격을 강제해 UWIN 서버에 부담을 주지 않습니다.
- **데이터는 설치 폴더 밖** — 세션·지도·정찰 결과는 데이터 폴더에만 둡니다.

## 더 보기

- **[UWIN MCP 소개 (웹)](https://dongjukim-79.github.io/uwin-mcp-dist/intro.html)** — 남성 내레이션이 있는 1분 30초 소개(소리 없이 보면 자막). 같은 내용의 [MP4 영상](https://dongjukim-79.github.io/uwin-mcp-dist/uwin-mcp-intro.mp4)도 있습니다.
- **[소개·사용법 발표자료 (웹)](https://dongjukim-79.github.io/uwin-mcp-dist/slides.html)** — 화살표 키만으로 넘기며 시연까지 보여 주는 18장. 부서에서 소개할 때 쓰세요. 인터넷 없이 쓰려면 [내려받기](https://github.com/dongjukim-79/uwin-mcp-dist/releases/download/materials/UWIN-MCP_slides.zip)(전체화면 실행 파일 포함).
- **[사용법 교육 영상 (웹)](https://dongjukim-79.github.io/uwin-mcp-dist/training.html)** — 설치부터 말로 시키기, 내 도구 만들기(L1·L2·L3)까지 5분 안에 봅니다. 영상 아래에 복사해 쓰는 추천 프롬프트가 있습니다. 내려받기: [HTML](https://github.com/dongjukim-79/uwin-mcp-dist/releases/download/materials/UWIN-MCP_training.html) · [MP4](https://github.com/dongjukim-79/uwin-mcp-dist/releases/download/materials/UWIN-MCP_training_1080p.mp4)
- **[설치·사용 매뉴얼 (웹)](https://dongjukim-79.github.io/uwin-mcp-dist/)** — 설치·연결·업무별 사용법·직접 자동화·문제 해결 전체. 브라우저에서 바로 읽을 수 있습니다.
- 같은 매뉴얼이 zip 안에도 있습니다 — 압축을 푼 폴더의 `UWIN MCP 설치·사용 매뉴얼.html`을 더블클릭해 브라우저로 여세요.
- [`custom/README.md`](custom/README.md) — 내 도구 만드는 법
- [`AGENTS.md`](AGENTS.md) — 코딩 AI용 개발 규칙
- [`CHANGELOG.md`](CHANGELOG.md) — 버전별 변경 내역

## 함께 만들어 가는 UWIN MCP

UWIN MCP는 한 사람이 만드는 도구가 아니라 **교직원이 함께 만들어 가는 도구**입니다. 들어 있는 업무 도구도 처음 만든 사람의 예시일 뿐이고, 여러분이 만든 자동화가 모이면 모두의 일이 줄어듭니다. 내 업무를 자동화했다면 나누어 주세요.

| 하고 싶은 것 | 방법 |
|---|---|
| **동료와 나누기** | 설치 폴더에서 `node scripts/share-my-tools.mjs <기능 이름>` → 바탕화면에 생긴 `uwin-mcp-contrib_….zip`을 전달. 받은 사람은 `node scripts/add-shared-tools.mjs <zip>` 후 AI 앱 다시 켜기(내 파일은 덮어쓰지 않음) |
| **모두가 쓰도록 기여하기** | 같은 zip(안의 `CONTRIBUTION.md` 빈칸을 채워서)을 제작자에게 메일로 — **dongjukim@ulsan.ac.kr**, 제목 `[UWIN MCP 기여] 기능 이름`. 검토해 다음 배포판 공통 업무로 넣고, 이름을 아래 "함께 만든 사람들"에 올립니다 |
| **아이디어·불편 알리기** | 코드가 없어도 됩니다 — "이 업무도 자동화되면 좋겠다", "여기서 막힌다"를 같은 메일로 |

코딩 AI에게 "내 도구를 공유 묶음으로 만들어줘"라고 해도 됩니다. 묶을 때 이메일·전화번호·결재 흔적 같은 것을 찾아 알려 주니, 보내기 전에 확인하세요.

### 함께 만든 사람들

아직 없습니다 — 첫 기여자가 되어 주세요!

## 함께 만든 도구

같은 제작자가 만들어 공개한 도구입니다.

- **[울산대 규정 MCP](https://github.com/dongjukim-79/uou-rule-mcp)** — 울산대학교 현행 규정 전체를 AI에서 조문 근거로 검색·인용하는 MCP 서버 · [소개 페이지](https://dongjukim-79.github.io/uou-rule-mcp/)
- **[가명화 MCP](https://github.com/dongjukim-79/pseudonymizer-mcp)** — 생성형 AI로 민감자료를 다룰 때 개인정보를 내 PC에서 가역 가명화하는 엔진 + MCP 서버 · [소개 페이지](https://dongjukim-79.github.io/pseudonymizer-mcp/)
- **[행사의 여왕](https://github.com/dongjukim-79/UOU_Event_Helper)** — 학교 행사(세미나·공유회·경진대회)의 행정 산출물을 계획부터 결과보고까지 만드는 로컬 웹앱
- **[주차등록 자동화 도우미](https://github.com/dongjukim-79/uou-parking-helper)** — QR로 모은 행사 참석자 차량번호를 nicepark 웹할인시스템에 일괄 등록하는 프로그램 · [소개 페이지](https://dongjukim-79.github.io/uou-parking-helper/)
- **[나만의 AI 비서 만들기](https://github.com/dongjukim-79/my-ai-secretary-guide)** — 프롬프트 하나를 붙여 넣으면 인터뷰부터 시작해 내 업무 비서를 만들어 주는 안내서 · [소개 페이지](https://dongjukim-79.github.io/my-ai-secretary-guide/)
- **[AI 에이전트 클러스터 시작 꾸러미](https://github.com/dongjukim-79/agent-cluster-kit)** — 여러 대의 컴퓨터에 있는 Claude를 지식 저장소와 작업 위임으로 묶는 설계서와 템플릿
- **[UOU 디자인 문법 (정본)](https://github.com/dongjukim-79/uou-design-md)** — 울산대 업무용 화면·문서·홍보물 디자인 규칙(DESIGN-UOU.md)과 학교 로고 SVG
- **[UOU 디자인 문법 · 울리니 공식형](https://github.com/dongjukim-79/uou-design-ulrinee-classic)** — 정본 디자인 문법 + 공식 마스코트 울리니(공식형)
- **[UOU 디자인 문법 · 울리니 모던형](https://github.com/dongjukim-79/uou-design-ulrinee-modern)** — 모던형 디자인 문법 + 공식 마스코트 울리니

— UWIN MCP v1.0.0-beta.20 · 제작: Kim DongJu · dongjukim@ulsan.ac.kr
