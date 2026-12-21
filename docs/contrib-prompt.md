# 기여 패키지 만들기 — 공유용 프롬프트

배포판(UWIN-MCP zip)을 받아 자기 업무를 직접 자동화한 분이, 만든 도구를 동료나 배포판 관리자와 나누고 싶을 때 쓰는 프롬프트다(선택 — 만든 도구는 `custom/`에 두기만 하면 본인 AI 앱에서 이미 말로 부를 수 있으므로, 나누지 않을 거면 필요 없다).
내 도구는 `custom/<업무>.js`(필요하면 `custom/lib/<업무>.js`)와 스킬 문서 `.claude/skills/<업무>/SKILL.md`로 이루어진다. 받은 사람은 같은 위치에 복사하고 AI 앱을 다시 켜면 바로 쓴다.
기여자는 아래 **프롬프트 본문**을 복사해 자기 UWIN-MCP 폴더에서 연 Claude Code(터미널 또는 Claude 데스크톱 앱 Code 탭)에 붙여 넣으면 된다.
Claude가 내 도구 파일만 골라 설명서(CONTRIBUTION.md)와 함께 zip 하나로 묶어 준다.
Claude 데스크톱의 일반 채팅은 파일을 못 다루므로 Code 탭이나 터미널 `claude`로 해야 한다.

받은 zip은 관리자가 이렇게 확인한다(관리자 전용 — 이 명령은 원본 저장소에만 있고 배포판에는 없다).

```bash
node scripts/contrib-diff.mjs ~/Downloads/uwin-mcp-contrib_<기능>_v<배포판 버전>_<날짜>.zip
```

결과(report.md·diffs·review)는 데이터 폴더 `contrib/` 아래에 생긴다. 차단 항목이 있으면 종료 코드 2.

---

## 프롬프트 본문 (여기서부터 끝까지 복사)

```text
내가 이 UWIN-MCP 폴더의 custom/ 에 직접 만든 자동화 도구를 동료나 배포판 관리자와 나누려고 해. 아래 순서대로 "기여 패키지" zip을 만들어 줘.

[지켜야 할 것]
- 이 폴더 안의 기존 파일은 하나도 고치거나 지우지 마. 새 폴더에 사본을 만들어 묶기만 해.
- UWIN에 접속하지 마. UWIN-MCP 도구, automation 폴더의 CLI, 로그인, 메뉴 스캔은 실행하지 마.
- 데이터 폴더는 열지 마. macOS는 ~/Library/Application Support/UWIN-MCP, Windows는 %LOCALAPPDATA%\UWIN-MCP, Linux는 ~/.local/share/uwin-mcp(XDG_DATA_HOME을 바꿨으면 그 아래) 이고, 세션·설정·화면 캡처·메뉴 지도·L2 결과가 들어 있어.
- 아래 파일·폴더는 내용을 읽지도, 패키지에 넣지도 마: node_modules, .git, .env로 시작하는 파일, config.json, automation/.state, automation/artifacts, docs/recon-map, gw-docs, tmp, logs, 이미지(png·jpg 등), pdf, hwp·hwpx, 엑셀·워드·파워포인트, csv, zip, keychain-login.js, set-credentials.sh, plan으로 시작하는 json, scan-raw.json, storageState json. (예전 버전을 쓴 폴더에는 automation/.state·artifacts에 로그인 세션과 업무 화면 캡처가 남아 있을 수 있어.)
- 비밀번호·인증번호는 어디에도 쓰지 마.

[1. 기준 버전]
package.json의 "version"을 읽어서 기준 버전(예: v1.0.0-beta.1)으로 알려 줘. build-info.json이 있으면 그 distVersion도 같이 보여 줘.

[2. 내 도구 파일 찾기]
내 도구는 이 자리에 있어:
- custom/ 의 .js 파일 중 이름이 _ 로 시작하지 않는 것 (README.md 와 _예시_… 파일은 배포판에 원래 있는 거라 빼)
- custom/lib/ 등 custom 아래 하위 폴더에 내가 만든 파일
- .claude/skills/ 아래 배포판 표준(pumui·jeonyong)이 아닌 폴더의 SKILL.md
각 custom 파일을 읽어서 api.tool(...)로 등록하는 도구 이름과 그 파일이 불러오는 다른 파일(import)을 정리하고, 도구를 업무별로 묶어서 나한테 확인받아. 업무가 여러 개면 업무마다 패키지를 따로 만들지 물어봐.
그리고 원래 받았던 배포판 zip(UWIN-MCP-dist_v<기준 버전>_<OS>.zip)이 있는지 나한테 물어봐. 다운로드 폴더에 있을 수 있어.
- 있으면: zip을 이 폴더 밖의 임시 폴더에 풀고, automation·mcp·scripts 폴더를 내용(해시)으로 비교해서 custom 밖에서 내가 고친 파일이 있는지 확인해.
- 없으면: 수정 시각을 보고 custom 밖에서 고친 것 같은 파일을 후보로만 보여 줘.
custom 밖의 원래 파일(automation/, mcp/)을 고친 게 있으면 패키지에 넣지 말고, 그 변경을 custom/ 의 새 파일로 옮길 수 있는지(공용 함수는 고치지 않고 불러 쓰기만) 나한테 설명해 줘. 원래 파일을 고친 도구는 업데이트 때 덮어써지고 받은 사람 PC에서도 깨질 수 있어.

[3. 안전 점검 — 고치지 말고 보고만]
패키지에 넣을 파일에서 아래를 찾아 파일:줄 목록으로 보여 줘. 값은 앞 두 글자만 남기고 *로 가려.
- 내 사번·아이디·부서코드·부서명·실명·전화·이메일처럼 사람이나 부서를 알아볼 수 있는 값이 코드나 스킬 문서에 직접 적힌 곳
- 실제 업무 내용(품의 제목·금액·참석자·학생 이름 등)이 예시나 테스트 값으로 들어간 곳
- 전자결재·상신·결재올림 버튼을 누르는 코드(btnGyeoljae, btnSendDraft, Batch() 등) — 있으면 그 파일은 넣지 말지 나한테 물어봐
- 비밀번호를 코드에 두거나 자동으로 입력하는 부분
- 속도 제한(throttle)을 끄거나 우회하는 부분, 여러 화면을 동시에 띄우는 부분
실제 업무 내용이 들어간 곳은 패키지 사본에서만 가상의 값으로 바꿀지 나한테 물어보고, 내가 좋다고 한 것만 바꿔. 원본은 그대로 둬.

[4. CONTRIBUTION.md 작성]
아래 제목을 그대로 쓰고, 모르는 칸은 나한테 물어서 채워. 내가 모른다고 하면 "모름"이라고 적어.
# 기여: <기능 이름>
- 기준 버전: v<기준 버전>
- 만든 사람: <이름 또는 별칭> / 소속(선택)
- 비교 방법: 배포판 zip과 비교함 / zip 없어 custom 밖 변경은 후보로만 확인
## 무엇을 자동화하나
(UWIN 메뉴 경로, 화면 코드나 주소에 보이는 pid 값, 하는 일 2~3줄)
## 어디까지 자동화하나
(어떤 상태까지 저장하는지. 결재·상신·제출·승인 버튼은 누르지 않는다는 것을 확인해 적기)
## 쓰는 법
(도구 이름 목록, AI 앱에서 하는 말 예시 2~3개, 받은 사람이 할 일: 같은 위치에 복사 → AI 앱 다시 켜기)
## 테스트한 것
("[테스트] 삭제예정" 제목으로 저장 → 확인 → 삭제까지 해 봤는지, 날짜, 결과. 안 해 봤으면 안 했다고)
## 파일
(custom/ 파일과 스킬 문서를 파일마다 한 줄 설명. custom 밖에서 고친 파일이 있었다면 무엇을 왜 고쳤고 패키지에서 뺐는지)
## 식별값·업무 내용 위치
(3번에서 찾은 목록. 가린 값 그대로)
## 알려진 문제·부탁
(안 되는 경우, 내 권한에서만 되는 것 같은 점, 관리자에게 바라는 것)

[5. 묶기]
- 이 폴더 밖(바탕화면)에 uwin-mcp-contrib_<기능 영문 짧은 이름>_v<기준 버전>_<YYYYMMDD> 폴더를 만들어.
- 그 안에 CONTRIBUTION.md를 두고, 패키지 파일은 files/ 아래에 원래 폴더 구조 그대로 복사해(예: files/custom/<업무>.js, files/custom/lib/<업무>.js, files/.claude/skills/<업무>/SKILL.md).
- 같은 이름의 .zip으로 압축해. macOS·Linux는 python3의 zipfile로(한글 파일명이 윈도우에서 안 깨지게), Windows는 PowerShell Compress-Archive로.
- 마지막으로 zip 안의 파일 목록을 보여 주고, 위 제외 항목이 하나도 없는지 다시 확인해 줘.
- 끝나면 zip 파일 위치와 "이 zip을 나눌 사람(동료나 배포판 관리자)에게 메신저나 공유폴더로 보내세요. 받은 사람은 files/ 아래 파일을 자기 UWIN-MCP 폴더의 같은 위치에 복사하고 AI 앱을 다시 켜면 됩니다"를 알려 줘. 메일·메신저 전송은 네가 하지 말고 내가 할게.
```
