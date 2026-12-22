# sboard 기술 명세 요약

> 구성 요소, 데이터 모델, API, 내부 동작을 정리한 참고 자료입니다. 설치와 사용 방법은 [README](../README.md)를 보세요.

| 구성 | 파일 | 실행 |
|---|---|---|
| 입력단 (single-file client) | `public/index.html` (`node build.js`로 `client/` + `shared/` 를 인라인) | 브라우저에서 열기 (`file://` 도 가능, settings → server 에 주소 입력) |
| 출력단 (node.js 서버, 의존성 없음) | `server.js` | `npm start` → `http://localhost:8080` |
| 출력 화면 (software output end) | `display/display.html` | `http://localhost:8080/display` |
| 소개 페이지 | `about/index.html`, `about/user-manual.html`, `about/use-cases.html` | `/about`, `/about/manual`, `/about/recommend` (공개, 로그인 불필요). 페이지끼리의 `*.html` 링크는 서버가 보낼 때 이 경로로 바꾸고, 파일 이름 주소(`/about/index.html` 등)는 301로 이 경로에 보냄. 색은 sboard 테마(`about/sboard-theme.css`, 라이트·다크·시스템은 `sboard-theme.js`, `localStorage['sboard.about.theme']`), 스크린샷은 `about/img/*.webp`(`/about/img/…`로 공개). `img[data-shot]`은 페이지 모드에 맞는 `-light`/`-dark` 그림을 보임. 스크린샷은 `node about/make-shots.js [이름 필터]`로 다시 만듦(임시 서버 + MCP로 예제 내용을 채우고 헤드리스 Edge/Chrome을 DevTools 프로토콜로 조작, `SB_BROWSER`로 브라우저 지정) |
| 인사 화면 (gas2-mdl) | `gas2/server.js`, `gas2/web/` | 모든 인스턴스에서 (로그온·시작 화면), `/gas2` |
| witmed 텍스트 모드 편집기 | `shared/witmed.js`(모델), `shared/syntax.js`, `shared/i18n-witmed.js`, `client/witmed.js`(패드의 화면) | 패드 메뉴 → ⌨ witmed ([witmed](#witmed-windowed-input-text-mode-editor-sharedwitmedjs)) |
| LLM 연동 (MCP 서버, 의존성 없음) | `mcp/server.js` | `claude mcp add sboard -- node <경로>/mcp/server.js` |
| 단일 실행 파일 빌더 | `tools/build-exe.js`, `tools/sea-pe.js` | `npm run build:exe` → `dist/sboard-<os>-<arch>[.exe]` (저장소에는 넣지 않음, `dist/`·`build/`는 gitignore). 테스트: `npm run test:exe`(선택, 실행 파일을 만들어 서버·MCP로 실행해 봄) |
| 공용 코어 | `shared/core.js` (히스토리 포맷, 재생, 래스터 연산), `shared/ui.js` (메뉴/렌더링), `shared/raster.js` (canvas 없이 획 래스터화·다각형 채우기·PNG), `shared/strokefont.js` (단선 벡터 폰트) | |

```
npm start          # build + server (PORT, SB_DATA 환경변수). 이 컴퓨터에서만 접속(127.0.0.1, IPv6가 있으면 ::1도)
npm run start:lan  # 다른 기기에서도 접속(--lan = SB_HOST=0.0.0.0, 모든 인터페이스). --host <주소>는 그 주소에서만
npm test           # 단위 테스트(도형·한글 IME 등) + 서버 통합 테스트 (작은 한도로 압축/리베이스/마이그레이션/복구 검증) + MCP 종단 테스트
```

## 데이터 모델

히스토리 라인: `<압축횟수>:<히스토리 인덱스> = <세그먼트ID>+<OP>:<매개변수>`

| OP | 세그먼트 ID | 매개변수 |
|---|---|---|
| `NEW` | 새 세그먼트 | `x,y,w,h,<raster>` — 전송 시 `b64:<blob>`, 저장 시 `src:<원본ID>` |
| `DEL` | 대상 | — |
| `RSZ` | 대상 | `w,h` (좌상단 기준, 축소 시 파괴적) |
| `POS` | 대상 | `x,y` (좌상단) |
| `DUP` | 새 세그먼트 | `원본세그먼트,x,y` (같은 원본 공유) |
| `MRG` | 대상 | `다른세그먼트,...` (대상에 합성, 인자 참조는 삭제) |
| `SUB` | 대상 | `다른세그먼트,...` (교차 영역 제거, 인자 참조는 삭제) |
| `CAP` | 새 세그먼트 | `마스크,원본1,원본2,...` (capture: 원본들을 z-순서로 합성하고 마스크에 잉크가 있는 곳만 남김(알파 × 마스크 알파). 마스크의 상자 위치·크기로 맨 위에 추가. 마스크와 원본은 그대로) |
| `ORD` | 대상 | `top` / `bottom` / `below,다른세그먼트` (z-순서만 이동; 내용·위치는 그대로) |
| `CSZ` | 임시 세그먼트 | `w,h` (캔버스 크기 변경. 빈 1×1 임시 세그먼트를 `NEW`로 만들어 이 줄의 세그먼트 ID로 쓰고 바로 `DEL`) |
| `PAT` | `patch` (이름표) | 캔버스 상태 diff 하나(퍼센트 인코딩한 JSON): `s` 만들거나 바꾼 세그먼트 `{id: [src,x,y,w,h]}`, `d` 지운 세그먼트, `o` 바뀐 z-순서 전체, `z` 캔버스 크기 `[w,h]`, `r` 쓰는 파생 래스터의 레시피 `{d…: recipe}`(ID = 레시피 해시라 서버가 검증), `b` 새 래스터(전송 시만 base64, 저장 시 원본으로 빠짐), `p` 나눠 보낸 조각 `[k,n]`(서버가 하나로 합침). 지금 패드는 `PAT`를 쓰지 않고 연산 줄로 커밋합니다(아래 "로컬 리비전"). 서버와 패드는 지난 히스토리의 `PAT`를 계속 읽고 재생합니다 |

- **세그먼트 참조 버퍼** = 상태 `{segs, order}` (+ 캔버스 크기 `size`, `CSZ`로 변경); **세그먼트 소스 버퍼** = `data/canvases/<id>/sources/*.bin` (불변, `n…`=내용 해시, `d…`=파생 연산 해시 → 양쪽이 같은 ID를 계산).
- 캔버스 파일: `meta.json`(참조 위치), `base.<gen>.json`(베이스 스냅샷), `backup.<gen>.log`, `history.<gen>.log`, `temp.json`(임시 버퍼, 아래).
- **임시 버퍼의 스냅샷 메타데이터** — 사용자 스펙 원문:
  ```
  - 히스토리와 분리된 현재 상태는 다음과 같은 스냅샷 메타데이터로 저장함. 이 데이터는 커밋된 내용이 저장되는 임시 버퍼에 보관됨.
    - 세그먼트 이미지
    - 세그먼트 위치 (좌측 상단 기준)
    - 세그먼트 크기
    - 직전에 수행된 연산
    - 상태 코드 (일반 상태, 임시 버퍼에 커밋된 변경사항 있음, 히스토리 압축에서 완료된 단계)
  ```
  - 구현(`server.js` `saveTemp`, 커밋할 때마다): `state.segs`(세그먼트마다 이미지 = 원본 ID `src`, 위치 = 왼쪽 위 `x`·`y`, 크기 `w`·`h`; 그리고 z-순서 `order`, 캔버스 크기 `size`), `last`(직전에 수행된 연산 = 커서 바로 앞 엔트리 `{op, seg, params, text}`; `PAT`이면 params 없이 설명만, 처음이면 null), `version`·`cursor`, `status`(상태 코드 `0` 일반 / `1` 임시 버퍼에 커밋된 변경 있음(최종 적용·플립 전) / `10+n` 압축 n단계 완료).
- **히스토리 버퍼와 압축 기준**: 히스토리 버퍼(백업 뒤)는 히스토리 로그 엔트리를 1024개(`HIST_SIZE`, 인덱스 0–1023 = `MAX_INDEX`)까지 담습니다. 가득 찬 상태에서 엔트리가 하나 더 들어오면 **그 엔트리를 넣기 전에** 압축합니다. 여러 줄인 커밋(MCP, 크기 변경 API)의 중간에서도 압축하며, 그 커밋은 버전 하나로 그대로 적용됩니다. `meta.json`의 `commits`(`[[from, to], …]`, 과거 것부터)는 커밋마다 그 엔트리들이 차지하는 타임라인 구간으로, 히스토리 탐색기와 패드의 커밋 단위 되돌리기가 씁니다(압축 기준에는 쓰지 않음). 커밋은 시작할 때 구간이 먼저 기록되므로 압축·마이그레이션이 다른 구간과 함께 옮기고, 압축이 가른 구간은 새 타임라인의 0에서 시작합니다. 기록이 시작되기 전의 캔버스(`commits` 없음)는 첫 커밋 때 지금까지의 엔트리를 하나씩 커밋으로 칩니다. 내보내기·가져오기(`.skbd`·`.sbml`의 `commits: "from-to …"`)도 이 구간을 옮기며, 히스토리가 1024개보다 긴 파일은 가져오지 않습니다.
- 원자적 압축: 빈 백업 → **최근 32개 엔트리**(`KEEP`)를 백업에 저장 → 베이스 스냅샷 → 빈 히스토리 → `meta.json` 교체(참조 이동, `commits`도 새 위치로) → 이전 버퍼 삭제 + 참조 없는 원본 GC. 크래시 시 `meta.json`의 세대만 유효.
- 압축 횟수 65535 도달 시 새 캔버스(`<id>~n`)로 같은 절차로 복제, 압축 횟수 0.
- 탐색기에서 백업 버퍼 구간으로 되돌린 뒤 편집하면 그 지점을 기준으로 재압축(rebase)됩니다.

## 입력단 사용법

**커밋 절차와 로컬 리비전** — 사용자 스펙 원문:

```
  - 모든 커밋 시도는 다음과 같은 과정으로 일어남.
    - 1. 클라이언트가 서버로부터 자신의 최신성을 검증함. 최신 상태인 경우 서버에서 클라이언트로 타임스탬프와 랜덤 문자열로 구성된 approval id를 발급함.
      - approval id는 openSyncCurrent 큐에 보관되며, 실제 커밋까지 1분 이상 지연되는 경우 해당 커밋을 타임아웃 처리하여 드랍함. openSyncCurrent 큐의 current 원소는 validSyncHead 참조를 통해 접근 가능함. (validSyncHead는 변수로서 참조될 수 없는 경우 함수로 구현됨)
    - 2. 클라이언트의 캔버스가 최신이 아니라면 flip 버튼을 통해 변경 사항을 받아오기 전까지 커밋이 거부됨.
    - 3. 클라이언트 캔버스가 최신이라면 클라이언트에서 합산된 새 변경사항과 approval id를 압축하여 전송함. (개정 명세 7b: 패드는 합산한 diff 대신 연산 줄을 보냄) 이때 커밋된 변경사항은 24개씩 나누어 대기-압축-전송 루프를 통해 준비 및 전송됨.
    - 4. 클라이언트의 approval id가 validSyncHead와 일치하는 경우 변경 사항을 출력단(서버 측)에 임시 저장하고 openSyncCurrent 큐의 current 원소를 삭제하며, 다음 원소를 current 원소로 지정하고 validSyncHead 참조를 이동함. 만약 일치하지 않는 경우 커밋을 거부함.
    - 5. 다음 2초동안 새로운 커밋 요청이 없으면 변경 사항을 최종 적용함.

- 히스토리 로그 엔트리는 로컬 변경사항(리비전) 추적에만 보조용으로 사용하며, 메인 로컬 리비전 로직은 분기 없는 diff stack으로 구현됨. 히스토리 로그 버퍼를 대체하는 히스토리 커밋 버퍼가 제공되며, 히스토리 탐색기로 이 버퍼를 탐색할 수 있음. 히스토리 압축은 히스토리 커밋 버퍼의 엔트리 개수를 기준으로 트리거됨. 변경사항은 캔버스 상태 데이터(스냅샷 메타데이터)의 diff로 보관 및 처리함. 변경사항을 커밋하는 경우 마지막 커밋 이후의 diff를 과거 건부터 순차적으로 합산하여 단일 변경사항으로 전송함.
  - diff stack은 두 개의 스택으로 구성되며, 각각 직전 커밋에 포함된 리비전(stRevPst)과 현재 변경사항을 담은 리비전(stRevCur)을 보관함. 두 개의 스택을 모두 관할하는 통합 인덱스 구현체가 존재하며, 이를 이용하여 로컬 변경사항을 되돌림. 출력단(서버)으로부터 내용을 fetch해온 경우, 이전 커밋의 리비전 정보가 없으므로 stRevPst는 비어 있으며, 현재 변경사항 이전 지점으로는 리비전 단위(개별 변경사항)가 아닌 커밋 단위(합산된 변경사항)로만 되돌릴 수 있음. 로컬 변경사항을 연속적으로 커밋한 경우라도, 현재 변경사항과 직전 1개 커밋의 범위 내에서만 리비전 단위로 되돌릴 수 있음.
```

**커밋 절차** — 모든 커밋 시도(패드, MCP, 크기 변경 `POST .../resize` 포함)는 다음 순서를 따릅니다 (서버 `server.js` "commit approvals", 패드 `client/app.js` `commit()` / `requestApproval()`).
1. 클라이언트가 서버에 자신의 최신성을 검증받습니다: `POST /api/canvases/<id>/approval {version}`.
   - 같은 캔버스이고(마이그레이션되지 않음) `version`이 서버와 같으면 최신입니다. 이때 서버가 **approval id**(`<밀리초 타임스탬프>-<랜덤 문자열>`)를 발급하고, 캔버스별 **`openSyncCurrent` 큐**의 끝에 넣습니다.
   - 응답은 `{approval, expiresAt, queue, head}`입니다.
   - 큐의 current 원소(맨 앞)는 함수 **`validSyncHead(c)`**로 접근합니다. 현재 원소가 사용·타임아웃으로 바뀌므로 변수가 아니라 함수입니다.
   - 발급 후 **1분**(`SB_APPROVAL_MS`, 기본 60000) 안에 커밋되지 않은 approval은 타임아웃으로 큐에서 버려집니다.
   - approval은 발급받은 버전과 인스턴스에 묶입니다. 다른 커밋이 적용되어 버전이 바뀌면 남은 approval들은 더는 성공할 수 없으므로(그 클라이언트들은 이제 뒤처짐) 함께 버려집니다.
   - 최신성만 보는 `GET /api/canvases/<id>/head`는 approval을 발급하지 않습니다. 그래서 FLIP의 판단처럼 커밋이 아닌 확인은 큐를 막지 않습니다.
2. 최신이 아니면 1단계가 409 `behind`로 거부되어 approval이 없고, 커밋하지 못합니다. 커밋 안 한 변경은 패드와 임시 버퍼(stash)에 그대로 두고, **FLIP**으로 변경 사항을 받아오기 전까지 커밋을 받지 않습니다.
   - FLIP은 최신이 아니면(또는 직전 확인에서 뒤처진 것으로 기록됐으면 `S.behind`) 디스플레이를 넘기지 않고, 서버의 최신 캔버스를 불러와(마이그레이션도 따라감) 커밋 안 한 엔트리를 그 위에 다시 적용합니다. 더는 적용되지 않는 엔트리는 버리고 알립니다.
   - 드로어는 뒤처진 동안 FLIP을 강조하고 "server has vN — FLIP to fetch"를 표시합니다.
3. 최신이면 클라이언트에서 **합산한** 새 변경 사항과 approval id를 함께 **압축해** `POST /api/canvases/<id>/commit {version, keep, entries, approval}`에 보냅니다.
   - 패드와 MCP 모두 히스토리 로그 엔트리 줄(`<seg>+<OP>:<params>`, 새 래스터는 `b64:` 인라인)을 24줄씩 나눠 대기 → 압축 → 전송 루프로 보냅니다(아래 "나누어 보내기"). `keep`은 서버의 커서이며, 서버는 줄 전체를 버전 하나로 저장합니다. 패드가 보내는 줄은 아래 "로컬 리비전"의 **커밋**을 보세요.
   - 이전 클라이언트는 상태 diff 하나(`PAT` 엔트리)를 24항목씩 조각으로 보낼 수 있고, 서버는 조각들을 다시 하나로 합쳐 받습니다.
4. approval id가 `validSyncHead`와 일치하고 발급받은 인스턴스가 보낸 것이면, 변경 사항을 출력단(서버)에 **임시 저장**하고 current 원소를 큐에서 지웁니다. 그러면 다음 원소가 current가 되어 `validSyncHead`가 그것을 가리킵니다.
   - 임시 저장: 히스토리 로그에 덧붙이고, 새 래스터 원본을 저장하고, 버전·커서·메타를 올리고, 임시 버퍼 상태를 COMMITTED로 둡니다. 그래서 다음 클라이언트의 최신성 검사와 모든 읽기(캔버스, 히스토리, 원본)는 이 커밋을 바로 봅니다.
   - 일치하지 않으면 409 `approval`로 거부합니다. approval이 없거나, 모르는 것이거나, 타임아웃됐거나, current가 아닌 경우입니다.
   - 거부된 approval도 큐에서 지웁니다. 큐 뒤에서 기다리던 다른 클라이언트를 막지 않게 하기 위해서입니다.
   - 권한 검사는 approval이 일치한 뒤에 합니다. 그래서 권한 부족으로 거부돼도 approval은 사용된 것으로 처리됩니다.
   - 서버의 버전 검사(409 `conflict`)는 이중 확인으로 남아 있습니다. 자동 리베이스는 하지 않습니다.
   - 패드: `approval` 거부를 받으면 새 approval로 3번까지 다시 시도합니다(0.4·0.8·1.2초 간격). 그래도 안 되면 "another commit holds the turn"을 알리고 변경은 패드와 임시 버퍼에 남깁니다. `behind` 거부는 2단계로 처리합니다.
   - MCP: 캔버스를 다시 읽고 approval부터 다시 받아 최대 3번 재시도합니다.
5. 그 캔버스에 **2초 동안 새 커밋 요청**(approval, 커밋 묶음, 커밋)**이 없으면 변경 사항을 최종 적용**합니다(`server.js` "final apply", `pendApply` / `touchApply` / `settleApply`).
   - 최종 적용: 현재 상태의 파생 래스터(합치기·빼기·캡처 결과)를 만들어 저장하고, 루트 인스턴스의 커밋이었으면 출력 화면을 자동 플립합니다(그 커밋의 UI 스냅샷과 함께). 인스턴스 커밋은 플립하지 않습니다.
   - 2초 안에 새 커밋 요청이 오면 기다림을 다시 시작합니다. 그래서 연달아 들어온 커밋은 마지막에 한 번만 최종 적용되고, 플립도 한 번입니다.
   - 그 사이에도 원본(`GET …/src/<id>`)과 렌더(`render.png`)는 필요할 때 만들어 보냅니다.
   - 명시적 FLIP(`POST /api/flip`)은 그 캔버스의 대기 중인 최종 적용을 먼저 끝내고 넘기며, 자동 플립은 하지 않습니다. 캔버스를 지우면 대기 중인 최종 적용도 버립니다. 서버를 Ctrl+C로 멈추면 대기 중인 것을 모두 최종 적용한 뒤 끝납니다.
   - `SB_APPLY_MS`로 기다리는 시간을 바꿉니다(0 = 바로 적용, 테스트용). 기본 2000.
   - 최종 적용 자체(파생 래스터 만들기)는 서버의 실행 흐름을 막으므로, 그동안 다른 요청은 기다립니다. 커밋 응답은 이 작업을 기다리지 않습니다.
- **로컬 리비전** (패드 `client/app.js` `S.revs`, `shared/core.js` `Revisions`·`stateDiff`·`applyPatch`·`splitPatch`·`joinPatches`):
  - 모델(`S.model`)은 서버가 커밋한 타임라인(베이스 + 백업 + 히스토리 + 커서)만 담습니다. 패드의 작업은 **작업 상태**(`S.revs.work`)와 그 위의 **분기 없는 diff 스택**입니다.
  - **두 스택과 통합 인덱스**: diff 스택은 `stRevPst`(직전 커밋을 이룬 리비전, 과거 것부터)와 `stRevCur`(그 뒤의 현재 변경 리비전)로 이루어집니다. `index`는 두 스택을 이어 붙인 순서(`stRevPst` 먼저)에서 적용된 리비전 수이고, `at(i)`가 그 자리의 리비전, `mark`(= `stRevPst.length`)가 커밋된 상태의 자리입니다. index 위쪽의 `stRevCur` 리비전이 다시 하기 쪽입니다.
    - 서버에서 받아온 경우(캔버스 열기, FLIP으로 받아오기, 다른 사람의 커밋 반영)는 `reset()`: `stRevPst`가 비어 있어, 현재 변경 이전으로는 리비전 단위로 되돌릴 수 없고(`commitOnly()`) 히스토리 탐색기에서 커밋 단위로만 돌아갑니다.
    - 이 패드가 커밋하면 `committed()`: 커밋된 상태로 가는 경로(`since`)가 새 `stRevPst`가 되고 `stRevCur`는 비며, 그 전 커밋의 리비전은 버립니다. 그래서 연속으로 커밋해도 리비전 단위 되돌리기는 현재 변경과 직전 커밋 하나까지입니다.
    - `stRevPst` 안으로 되돌린 뒤 새로 변경하면 그 위의 리비전이 잘려 나가고(`cut`, `mark`가 null), 커밋된 상태는 더 이상 스택 위에 없습니다(분기 없음).
    - `since`는 커밋된 상태에서 작업 상태까지의 경로입니다: 변경과 다시 하기는 그 리비전, 되돌리기는 그 역(`fwd`·`back`을 바꾼 것)을 더하고, 바로 앞 걸음의 역이면 서로 지웁니다.
  - 변경 하나(`applyLocal` 한 번: 획 하나, 세그먼트 연산 하나, 붙여넣기 하나 …)가 리비전 하나 `{fwd, back, entries}`입니다. `fwd`·`back`은 캔버스 상태 데이터(스냅샷 메타데이터: 세그먼트 `{src,x,y,w,h}`, z-순서, 캔버스 크기)의 diff 두 방향이고, `entries`는 그 변경을 만든 히스토리 로그 엔트리입니다. 엔트리는 **보조용**으로만 씁니다: 커밋 안 한 변경 수, 임시 버퍼, 다른 상태 위로 작업을 다시 적용할 때.
  - **되돌리기 / 다시 하기**: 메뉴의 `↶ undo` · `↷ redo`, 키보드 `Ctrl/⌘+Z` · `Ctrl/⌘+Shift+Z`(또는 `Ctrl/⌘+Y`). 되돌리기는 `back`을 적용하고 인덱스를 내리며, 다시 하기는 `fwd`를 적용하고 올립니다. 새 변경은 다시 하기 쪽을 비웁니다(분기 없음). 직전 커밋의 리비전(`stRevPst`)도 되돌릴 수 있고, 그 되돌림이 다음 커밋의 변경이 됩니다. 더 되돌릴 리비전이 없으면 "그 전 상태는 커밋 단위로: 기록"을 알립니다. 두 스택을 합쳐 최대 1000개이며, 넘치면 가장 오래된 것(`stRevPst`부터)을 버립니다.
  - **커밋**(연산 줄, 개정 명세 7b): 보낼 것은 커밋된 상태에서 작업 상태까지입니다(가상 세그먼트는 따로 된 레이어라 여기에 없음). 둘이 같으면(되돌려서 제자리) 보낼 것이 없습니다.
    - 보통은 마지막 커밋 이후 리비전들의 `entries`를 과거 것부터 이어 보냅니다(`core.commitEntries`, `commitLines`). 되돌린 리비전의 줄은 빠집니다.
    - 보내기 전에 그 줄을 커밋된 상태 위에 패드에서 다시 적용해 봅니다. 목표 상태에 이르지 않으면(직전 커밋 안으로 되돌린 작업, 커밋 단위 되돌리기, 탐색기의 "set here", 가상에서 공통으로 바꾼 세그먼트, diff로 다시 적용한 작업) 상태 diff를 연산 줄로 바꿔 보냅니다(`core.stateLines`): 캔버스 크기(1x1 임시 세그먼트의 NEW·CSZ·DEL), 지운 세그먼트 DEL, 새 세그먼트 NEW(`src:<id>`), 래스터나 크기가 바뀐 세그먼트 DEL + 같은 ID로 NEW, 옮긴 세그먼트 POS, 마지막으로 z-순서가 처음 달라지는 곳부터 ORD top. 이미 서버에 간 연산을 이 줄들이 되돌립니다(보상 줄).
    - 새 래스터는 `b64:`로 줄에 넣습니다(`wireLine`). NEW 줄이 `src:`로 가리키는데 커밋된 상태가 쓰지 않는 원본은 마지막 요청의 `sources`에 붙입니다: 파생 래스터는 레시피로(입력을 따라가며), 이 패드에만 있는 래스터는 base64로.
    - 줄을 24개씩 묶어 보냅니다(아래 "나누어 보내기"). 성공하면 작업 상태가 새 커밋된 상태가 되고(`committed()`), 그 커밋의 리비전이 `stRevPst`로 남습니다.
    - 히스토리가 빨리 찹니다: 획 하나가 NEW와 병합 줄 등 여러 줄이 되므로 1024줄 압축 기준에 더 자주 닿습니다.
  - **서버, 커밋의 원본** (`sources = { blobs: {id: base64}, recipes: {id: recipe} }`, `commitSources`): 래스터는 ID가 내용의 해시와, 레시피는 ID가 레시피의 해시와 같아야 하고, 레시피의 입력은 서버가 아는 것이거나 같이 와야 합니다. 파생 래스터는 서버가 계산해 원본으로 저장합니다. 최대 4096개.
  - **서버, `PAT`(이전 클라이언트와 지난 히스토리)**: 받은 엔트리에서 `[k,n]` 표시가 붙은 `PAT` 조각을 순서대로 하나로 합칩니다(빠지거나 순서가 틀리면 400). `PAT`를 적용할 때는 다음을 확인합니다.
    - 레시피는 ID가 레시피의 해시와 같아야 합니다.
    - 세그먼트의 원본과 레시피의 입력은 서버가 아는 것이거나 같은 패치에 있어야 합니다.
    - 새 래스터는 ID와 크기가 맞아야 합니다.
    - 주어진 z-순서는 모든 세그먼트를 한 번씩 담아야 합니다.
  - 새 래스터는 원본 버퍼에 저장하고 엔트리에서 빼며, 레시피는 엔트리에 남아 다시 읽을 때 등록됩니다. 권한: 크기를 바꾸면 `sys/canvas`, 세그먼트를 만들거나 지우거나 래스터·크기를 바꾸면 `sys/segment`, 이동과 z-순서만이면 `sync/write`만.
  - **FLIP으로 받아오기 / 임시 버퍼 / 오프라인 작업**: 커밋 이후의 리비전을 그 엔트리로 하나씩 다시 적용합니다. 그래서 세그먼트에 합치는 변경은 서버 쪽 최신 세그먼트에 합쳐집니다. 엔트리가 없는 리비전(히스토리 탐색기의 "set here")이나 커밋 지점보다 뒤로 되돌린 작업은 상태 diff를 느슨하게 적용합니다(없는 세그먼트 삭제는 건너뛰고, 이름 없는 세그먼트는 위에 둠). 받아오면 그 전의 리비전은 버립니다(다른 사람의 변경 위에서는 맞지 않으므로).
  - **merge segments 되돌리기** — 사용자 스펙 원문: `merge segments 연산을 되돌린 경우, 해당 연산의 대상이었던 세그먼트는 모두 select add를 통해 선택된 상태로 지정됨. (자동 병합 대상으로 지정) 세그먼트 선택 표시는 보이지 않으며, unselect segment 기능을 통해 선택을 취소할 수 있음.`
    - 구현: 사용자가 한 합치기(세그먼트 메뉴의 merge, merge all into default 등; 커밋 때 pre-merge 버퍼가 자동으로 합치는 것은 제외)의 리비전은 합치기마다 `[대상, 합쳐진 세그먼트들]`을 `merged`로 기억합니다. 그 리비전을 되돌리면 되살아난 세그먼트가 select add처럼 선택됩니다: 대상이 선택의 첫째이고, 나머지는 대상의 pre-merge 버퍼에 들어가 **자동 병합 대상**이 됩니다(커밋 때, 또는 대상에 연산을 할 때 다시 합쳐짐). 선택 표시는 대상을 포함해 모두 그리지 않습니다(`S.selHidden`; 오버레이, FLIP 표시, 세그먼트 메뉴 제목). `unselect`는 선택과 숨김을 지우고, 이 세그먼트들을 pre-merge 버퍼에서도 빼서 따로 남게 합니다. select로 다시 고르거나 select add로 하나를 누르면 그 세그먼트의 표시는 다시 보입니다.
  - **커밋 단위 되돌리기**: 두 스택을 다 되돌린 뒤(인덱스 0)에는 되돌리기가 커밋 하나씩 내려갑니다(`undoCommit`, `commitBefore`): 맨 아래 상태의 타임라인 위치(`bottom`: 받아온 경우 서버 커서, 이 패드가 커밋한 경우 그 커밋의 시작)에서 그 위치에서 끝나는 커밋의 시작으로, 그 커밋의 변경을 합산한 diff 하나를 리비전으로 두 스택 아래(`stCommit`)에 놓고 되돌립니다. 그래서 다시 하기로 되돌아올 수 있고, 그 되돌림이 다음 커밋의 변경이 됩니다. 아무것도 바꾸지 않은 커밋(커서만 옮긴 것)은 건너뜁니다. `commits`가 없는 캔버스는 엔트리 하나씩입니다.
  - 히스토리 탐색기는 서버의 **히스토리 커밋 버퍼**를 봅니다: 한 단계가 커밋 하나(`commitStops`, 여러 줄인 커밋은 첫 줄과 "+ n개 더"). "set here"는 그 지점의 상태를 리비전 하나로 만들어 커밋합니다(서버의 커서를 옮기지 않고 그 상태로 가는 연산 줄을 덧붙임). 드로어의 `rev a/b`는 통합 인덱스 / 두 스택의 리비전 수입니다.
- **한 번에 보내기**: 패드와 MCP는 커밋의 엔트리를 approval id와 함께 압축해 **한 요청**(`POST /api/canvases/<id>/commit`, gzip)으로 보냅니다(개정 명세의 3단계; 24개씩 나눠 보내는 단계는 명세에서 빠짐).
  - 서버는 예전 패드를 위해 나눠 받기도 그대로 받습니다: 마지막 묶음을 뺀 각 묶음을 `POST …/commit/part {approval, part: 0,1,…, entries(1–24줄)}`로, 마지막 묶음을 `POST …/commit {…, staged: 보낸 묶음 수}`로. 쌓인 줄과 마지막 묶음은 한 번의 커밋(버전 하나, 전부 적용되거나 전부 거부)이고, approval은 validSyncHead이고 그 인스턴스의 것이어야 하며, 묶음을 받을 때마다 approval의 타임아웃을 다시 시작합니다. 최대 4096묶음.
- **전송 압축**: 커밋과 동기화 데이터는 압축해서 주고받습니다(패드, MCP 공통). 커밋 요청은 크기와 상관없이 늘 gzip입니다.
  - 요청: 1 KiB(`COMPRESS_MIN`) 이상인 JSON 본문은 클라이언트가 gzip으로 보내고 `Content-Encoding: gzip`을 붙입니다. 브라우저는 `SBUI.jsonBody`(`CompressionStream`, 없으면 평문), MCP는 `zlib.gzipSync`를 씁니다.
  - 서버의 `readBody`는 `gzip`·`deflate`·`br`을 풀고, 크기 제한은 푼 뒤의 크기에 적용합니다(압축 폭탄 방지). 모르는 인코딩은 415 `encoding`, 깨진 본문은 400입니다. CORS 허용 헤더에 `Content-Encoding`을 넣었습니다.
  - 응답: `Accept-Encoding: gzip`을 보낸 클라이언트(브라우저, fetch)에는 1 KiB 이상인 JSON·텍스트 응답(캔버스 상태·히스토리, 엔트리 본문, 페이지)을 gzip으로 보냅니다(`Vary: Accept-Encoding`). 이미 압축된 래스터 블롭, PNG, 파일 내려받기는 그대로 보냅니다.
- **이벤트(롱 폴링)**: 출력 화면(`GET /api/events`)은 서버 이벤트를 SSE가 아니라 롱 폴링으로 받습니다(`shared/feed.js`). 그래서 SSE를 넘기지 못하는 프록시·터널 뒤에서도 동작합니다.
  - 요청: `?after=<seq>&epoch=<epoch>&wait=1`. 응답 `{epoch, seq, events:[{seq, type, data}]}`. 읽을 이벤트가 없으면 다음 이벤트까지, 길어야 25초 붙잡고 있다가(그때는 `events: []`) 답하고, 클라이언트는 받은 `seq`로 바로 다시 묻습니다. 그래서 지연은 SSE 때와 거의 같습니다. 같은 차례에 난 이벤트는 한 응답으로 옵니다.
  - 커서 없는 첫 요청, 다른 `epoch`(서버가 다시 시작됨), 보관한 최근 256개보다 뒤처진 커서에는 바로 `{epoch, seq, reset: true, events: []}`를 줍니다. 클라이언트는 보이는 것을 다시 읽고 `seq`부터 이어 읽습니다. 출력 화면의 reset에는 `hello {seq, settings}`가 붙습니다.
  - 클라이언트는 연결 오류면 2.5초 뒤 다시 묻고, 빈 응답이 1초 안에 돌아오면 1초 쉰 뒤 묻습니다. 예전 SSE 스트림(`text/event-stream`)은 없앴습니다.
- 자동 동기화(`auto sync`)는 커밋 안 한 변경이 없으면 최신 내용을 그대로 불러오고, 있으면 내용을 바꾸지 않고 뒤처졌다는 사실만 기록합니다. 메뉴의 `sync now`는 명시적인 받아오기라 FLIP처럼 다시 적용합니다.
- 커밋을 먼저 해야 하는 동작(다른 캔버스 불러오기, 새 캔버스, 새 캔버스에서 계속하기, 히스토리 탐색기 진입, 다른 인스턴스로 이동)은 커밋이 거부되면 멈춥니다.
- 임시 버퍼는 다시 접속했을 때 기준 버전이 같으면 그대로, 달라졌으면 최신 상태 위에 엔트리를 하나씩 다시 적용해 복구합니다(거부된 뒤 창을 닫은 경우).

- 화면 배치: **메뉴 패널** `#side`(위: 현재 세션 정보 `#info`와 접기 단추 `#b-menu`, 아래: 메뉴 캔버스 `#mscr`) + **스테이지**(캔버스 `#pad`, 그 아래쪽에 겹치는 버튼 드로어 `#drawer`, 캔버스 바로 아래 드로어 손잡이 `#b-drawer`).
  - integrated·synced(`POPUP_MODES`): `body.menu-popup`. 스테이지가 화면 전체를 쓰고, 메뉴 패널은 그 위 왼쪽에 뜨는 **팝업 메뉴**입니다(세로 화면은 드로어 위쪽 가로 전체). 어느 화면에서나 `#b-menu`로 접으며, 접으면 세션 정보 한 줄만 남습니다. 도구 배지는 팝업에 가리지 않게 캔버스 오른쪽 위(`badgeRight`)에 그립니다.
  - local-cached·dedicated: 메뉴 패널이 스테이지 왼쪽의 **별도 메뉴 화면**(사이드 패널)입니다. 세로 화면에서는 스테이지가 위, 메뉴 화면이 아래(세션 정보는 한 줄)로 갑니다.
  - 버튼 드로어: **commit**(원형), **clear**(원형; 탭: 커밋 전 변경/점 버퍼 폐기, 길게: 캔버스 전체 삭제 — 히스토리에 기록), 리비전(`rev 커서/길이 · v버전 · c압축 횟수`)과 커밋 안 한 변경 수 `#rev`, **FLIP**(사각형; 탭: 플립, 길게: 커밋 후 종료).
  - 드로어 열림/닫힘은 인스턴스별 설정(`cfg.drawer`, 기본 열림)에 저장됩니다. 닫으면 캔버스 전체에 쓸 수 있습니다.
  - 접기 설정은 `cfg.menuOpen`(기본 펼침, `body.menu-closed`)입니다. 팝업 메뉴는 늘 접을 수 있고, 사이드 패널은 모바일 레이아웃(`(orientation: portrait), (max-height: 520px)`)에서만 접힙니다.
    - 세로 화면은 패널이 세션 정보 한 줄로 줄고, 낮은 가로 화면은 패널이 버튼 폭의 세로 띠가 됩니다.
    - 6칸 키보드(`S.kb`)나 히스토리 탐색기(`S.explorer`)가 열려 있는 동안은 접혀 있어도 펼쳐 보입니다(설정은 그대로).
    - 데스크톱 레이아웃에서는 버튼이 숨겨지고 접힘 설정은 무시됩니다.
- **sboard 색 테마** (`shared/ui.js`, 패드, 출력 화면, 인사 화면에 적용; witmed 구문 강조의 `sb:` 테마도 같은 색을 씀):
  - 프리셋 = `{ label, mood, accent, alter, secondary, point }`. 액센트 컬러, 액센트 얼터레이션 효과(`ALTERS`: flat, lift, deep, glow, shift, soft), 세컨더리 컬러, 포인트 컬러입니다. `normTheme()`가 검사·정리합니다(이름 1–24자, 색 `#rrggbb`/`#rgb`, mood·alter는 목록 안).
  - 분위기 그룹 `MOODS`: warm 따뜻함, cool 시원함, creative 창작과 열정, calm 차분한 집중, clean 정갈함. 기본 프리셋 16종(그룹마다 3–4종, 이전 8종 이름 유지). `themeGroups()`가 그룹별 프리셋 키를 돌려줍니다(기본 → 사용자 지정 순).
  - 모드는 `dark | light | system`이고, `system`은 `prefers-color-scheme`을 따르며 바뀌면 바로 다시 적용합니다(`onSystemTheme`).
  - `derive()`가 네 값에서 두 모드의 팔레트를 만들고, `THEME_ROLES`가 팔레트 색마다 어느 값이 정하는지 밝힙니다(모든 색이 정확히 한 역할).
    - **액센트 (메인 테마 색상)**: accent, accent2, accentFg, hiLine, hiMute, glow, on/onLine(열린 메뉴 단추), ring(`--ring`, 입력 칸 테두리). 켜진 메뉴 칸과 `hot` 버튼(commit, FLIP).
    - **세컨더리 (배경색 및 보조 테마 색상)**: 세컨더리 색을 색조 그대로 휘도 목표까지 어둡게/밝게 한(`toLum`) 단계 색입니다. 다크: surface 0.009 < bg 0.016 < line 0.032 < btn 0.05 < btnLine 0.085, 라이트: surface 0.9 > bg 0.78 > btn 0.66 > line 0.6 > btnLine 0.5. panel·menuBg·toast·badge·tile·margin·shadow도 이 단계에서 나오고, fg·mute·sess·종이에도 섞입니다. 출력 화면 배경도 `bg`, 단추도 `btn`/`fg`입니다.
    - **포인트 (강조 색상)**: point(=warn, 패널·알림 위 3:1), pointOnPaper(종이 위 3:1), pointSoft. 보내지 않은 변경·FLIP 안내(`#rev .pend`), 알림 왼쪽 띠, `drawOverlay` 정보 배지의 표시 막대, 출력 화면의 HISTORY PREVIEW.
    - 한 값만 바꾸면 그 역할의 색만 바뀝니다(액센트·포인트; 테스트로 확인). 글자 색은 `fit()`으로 대비(본문 7:1 — 버튼 위 포함, 흐린 글자 3.2:1, 세션 4.5:1, 포인트·액센트 3:1)를 맞추고, 액센트 위 글자(`accentFg`)는 두 그라데이션 색 모두에서 3:1 이상입니다.
  - 효과는 `accent2`(그라데이션 둘째 색: lift 밝게, deep 어둡게, shift 포인트 쪽), `hiLine`, `on`/`onLine`, `glow`(빛번짐)로 나타납니다. `drawMenu`는 켜진 칸을 그라데이션·그림자로 그리고, CSS 변수 `--btn-hi-bg`, `--hi-glow`, `--ring`, `--point`, `--point-soft`가 추가됐습니다. 메뉴 칸에 `swatch`를 주면 색 칩을 그립니다.
  - `palette(name | 정의 객체, mode)`(정의 객체는 미리 보기용), `setTheme`, `themeCss`, `applyThemeCss`. 모르는 키는 sboard로 돌아갑니다.
  - 사용자 지정 프리셋: 서버 `<data>/themes.json {presets:[{id:'my-…', …, creator, created}]}`(최대 64개). `GET /api/themes` → `{moods, alters, presets}`(누구나), `POST /api/themes`(들어올 수 있는 화면이면 누구나, 201), `DELETE /api/themes/<id>`(만든 인스턴스 또는 루트; 기본 프리셋 403, 없으면 404). 바뀌면 이벤트 `themes`로 알립니다. 클라이언트는 `setCustomThemes(list)`로 넣고 `localStorage['sboard.themes']`에 캐시합니다.
  - 패드: `cfg.theme`(기본 `sboard`), `cfg.themeMode`(기본 `dark`). settings의 `theme ▸`(모드 3칸 + 분위기 그룹 5칸 + `＋ new preset`)와 `light / dark`(한 번에 전환). 그룹 메뉴는 프리셋(색 칩), `＋ new preset`, `✕ delete ▸`(지울 수 있는 것이 있을 때, 확인 한 번). 프리셋 편집기는 그룹·색 3개(견본 24색 또는 hex 입력)·효과·이름을 고르며, 편집기가 메뉴 스택에 있는 동안 초안을 미리 보여 줍니다. 첫 화면을 그리기 전에 적용합니다.
  - 출력 화면: 분위기별 `<optgroup>` 테마 목록, `T`는 다음 프리셋. 열 때 `/api/themes`를 읽고 이벤트 `themes`로 갱신합니다.
  - 바뀌는 것은 UI 색뿐입니다. 캔버스 바탕(흰색), 잉크, 선택·기준점 마커 색은 그대로라서 판서 내용과 출력 화면은 테마의 영향을 받지 않습니다. 잉크가 없는 모드의 종이(`paper`)와 펜 궤적(`trail`)은 늘 밝은 종이 위 어두운 궤적입니다.
  - 출력 화면: 단추 Theme(테마 순환, `T`)·◐(모드 순환, `L`), `localStorage['sboard.display.theme']`에 저장, `?theme=<이름>&mode=<모드>`가 우선합니다.
  - 테스트(`test/theme.test.js`): 모든 테마·모드에서 글자 대비 7:1 이상, 강조 위 글자 3:1 이상, 종이 위 궤적 7:1 이상, 기본값은 원래 색(`#16181d`) 유지.
    - 접힘 상태는 렌더 시작 시(`applyPanels`) 먼저 적용한 뒤 두 캔버스의 크기를 잽니다.
  - 안내 메시지는 캔버스 위 가운데 `#toast`, 도구 배지는 캔버스 왼쪽 위(드로어에 가리지 않도록 `badgeTop`)에 표시합니다.
- 메뉴는 사이드 패널에 **늘 열려 있습니다**(MENU 버튼 없음). 메뉴 스택이 비면 루트 메뉴(draw, line, segment, calc, shape, text, history, canvas, viewport, exchange, dynamics(켜져 있을 때), settings; `root: true`라 뒤로 안내 없음)를 보여 줍니다.
  - 모든 메뉴 엔트리는 **슬릿형**입니다: 윗변·아랫변이 수평이고 옆변이 오른쪽으로 기운 평행사변형(윗변이 높이의 25%만큼 오른쪽으로 밀림). 칸은 `{x, y, w, h, sl}`이고 한 줄의 칸들은 빈틈없이 맞물리며, 탭 판정도 기운 옆변을 따릅니다.
  - `square` 레이아웃: 슬릿 격자(칸 비율 가로:세로 = 1.25:1). 스크롤 없이 가장 크게 들어가는 열 수를 고르고, 4칸 폭 / 6줄 높이보다 작아지면 대신 스크롤합니다. 위쪽 정렬.
  - `wide` 레이아웃: 한 줄에 슬릿 하나(목록).
  - 상·하단 여백 탭 = 스크롤(스크롤할 게 없으면 뒤로). 좁은 패널에서는 위쪽 안내가 `◀`/`▲`로 줄어듭니다.
  - 메뉴(하위 메뉴, 키보드, 탐색기 메뉴 포함)는 **출력단에 표시하지 않습니다.** 메뉴 패널이 늘 열려 있어 미러링하면 출력 화면을 가리기 때문입니다. 패드의 UI 스냅샷(`ui`)에는 `menu`가 없고, 디스플레이는 `ui.menu`가 들어 있는 스냅샷(이전 버전 패드, 저장된 프런트 버퍼)을 받아도 그리지 않습니다.
- 도형 도구 (메뉴 패널 → △ shape, `shared/shapes.js`): 도형을 고르면 `shape` 도구가 되고, 탭한 점은 점 버퍼(`S.points.pick`, 보라색 □)에 쌓입니다. 필요한 개수가 차면 `Shapes.build(kind, pts, cfg.shape)`가 꺾은선을 만들어 선 굵기 `line r`·현재 색으로 그립니다(`inkAdd`, 선택된 세그먼트가 있으면 거기에 합침). 도구 배지에 다음에 찍을 점이 표시됩니다. 좌표는 캔버스 px, y는 아래로 증가("위" = y가 작음).

  | 도형 (`kind`) | 점 | 만드는 법 |
  |---|---|---|
  | 종방향 수직선 `vline` | 시작점, 높이 기준점 | 기준점의 y만 사용: 시작점 → (시작.x, 기준.y) |
  | 횡방향 수평선 `hline` | 시작점, 너비 기준점 | 기준점의 x만 사용: 시작점 → (기준.x, 시작.y) |
  | 각 `angle` | 시작점(한쪽 끝), 교점, 종점 | 교점은 x만 사용해 첫 변이 시작점에서 수평으로 (교점.x, 시작.y)까지 갑니다. 둘째 변은 교점에서 첫 변과 메뉴의 각도를 이루며, 종점이 시작점보다 위면(종점.y < 시작.y) 위로, 아니면 아래로 꺾입니다. 둘째 변은 종점의 x에서 끝납니다(둘째 변이 거의 수직이라 방향의 \|cos\| < 0.2이면 길이 = \|종점.x − 교점.x\|). 각도는 0 < θ < 360° (2π) |
  | 원 `circle` | 중심점, 반지름 기준점 | 반지름 = 두 점 사이 거리 |
  | 타원 `ellipse` | 중심점, 횡반경 기준점, 종반경 기준점 | 횡반경 = \|x 차\|, 종반경 = \|y 차\| |
  | 직사각형 `rect` | 좌상단, 횡변 기준점, 종변 기준점 | 오른쪽 변 x = 둘째 점의 x, 아래 변 y = 셋째 점의 y |
  | 정사각형 `square` | 좌상단, 우하단 | 한 변 = max(\|dx\|, \|dy\|), 방향은 드래그 방향 |
  | 평행사변형 `para` | 좌측 종변 상단, 좌측 종변 하단, 상단 횡변 우측 기준점 | 셋째 점의 x로 윗변 길이를 정하고, 오른쪽 변은 왼쪽 변과 평행 |
  | 마름모 `rhombus` | 중앙 상단, 우측 끝점 | 중심 (상단.x, 우측.y) 둘레에 직각삼각형 네 개를 이어 붙이고 빗변만 남긴 것 |
  | 직각삼각형 `rtri` | 빗변 상단 끝점, 빗변 하단 끝점 | 직각은 상단 끝점 바로 아래 (상단.x, 하단.y) |

  - 원·타원은 둘레 약 4px마다 꼭짓점 하나(24–720개)인 닫힌 꺾은선입니다.
  - 각도 입력은 계산기 식(`pi/3`, `180-35`)을 받고 `unit`으로 육십분법(°)/라디안을 바꿉니다. 설정은 인스턴스별 `cfg.shape = {kind, angle, unit}`(기본 circle, 60°)에 저장됩니다. 범위를 벗어나거나 교점이 시작점과 같은 x면 그리지 않고 알립니다.
  - 도구를 바꾸거나 `clear points`, 드로어의 clear(탭)로 점 버퍼를 비웁니다.
- 키보드: `a g m s y 0` 6칸 → 두 번째 탭으로 글자 결정 (`y` 칸에 space/⌫/⏎/⇧, `0` 칸은 숫자·기호 메뉴).
  - 같은 값을 공유하는 `<input id="kbin">` 입력 칸이 함께 열려 일반 키보드(물리·시스템 키보드, IME 조합, 붙여넣기)를 받습니다. Enter = 완료(IME 조합 중 Enter는 무시), Esc = 취소, 비밀번호는 `type=password`.
  - `pointer: coarse` 기기에서는 `inputmode="none"`으로 열려 시스템 키보드가 패드를 가리지 않고, 입력 칸을 탭하면 `inputmode="text"`로 바꿔 시스템 키보드를 띄웁니다.
- 패드 모드: settings → pad mode (아래 표). 이전 이름 separated/blind/async 설정은 local-cached/dedicated/synced로 자동 변환됩니다.
- 출력 자동 플립 토글: settings 또는 디스플레이 우하단.

### 캔버스 단위 작업 (메뉴 패널 → canvas)

사용자 명세(원문 그대로):
```
  - canvas-level operations
    - create / remove canvas
      - set canvas name / randomize canvas name (choose one)
        - randomize canvas name의 경우, 미국 또는 유럽의 지명 + 시간대 표현 + 3자리 랜덤 숫자로 구성된 랜덤 이름이 부여됨.
    - rename canvas
    - resize canvas (숫자 입력 또는 증감 버튼) (임시로 크기 1x1의 빈 세그먼트를 생성하고, 캔버스 크기 조정 동작을 기록하는 세그먼트 ID로 사용한 뒤 삭제) (캔버스의 크기에는 제한이 없음)
```
- 캔버스 이름:
  - 캔버스에는 id(폴더 이름, 바뀌지 않음)와 따로 사람에게 보이는 이름이 있습니다(`meta.name`).
  - 이름은 한 줄입니다. 제어 문자는 빼고 공백은 하나로 줄이며, 최대 60자입니다(`core.cleanCanvasName`, `NAME_MAX`).
  - 무작위 이름(`core.randomCanvasName`)은 미국·유럽 지명(`NAME_PLACES`) + 시간대 표현(`NAME_TIMES`) + 3자리 숫자(000–999)입니다. 예: `Lisbon Twilight 042`.
  - 이름은 캔버스 목록과 페이로드(`name`)에 들어가고, continue로 이어진 캔버스와 .skbd/.sbml 내보내기·가져오기로 이어집니다.
  - 이름이 없던 이전 캔버스는 id로 보입니다.
- API:
  - `POST /api/canvases { name }`: 이름을 정해 생성합니다. `name`을 빼거나 `random: true`를 주면 무작위 이름입니다. 빈 이름은 400입니다.
  - `POST /api/canvases/<id>/rename { name } | { random: true }`: 이름을 바꿉니다(`sys/canvas`).
  - MCP: `sboard_create_canvas`에 `name`이 생겼고, `sboard_canvas`에 `rename` 동작이 생겼습니다.

| 항목 | 동작 |
|---|---|
| new canvas ▸ | 이름을 하나 고릅니다: `✎ set name`(입력) 또는 `🎲 random name`(누를 때마다 새로 뽑음, 기본값). 메뉴 제목에 지금 이름이 보입니다. 그다음 `▭ canvas size ▸` 크기 편집기(W/H 숫자 입력 또는 −/+ 버튼, 증감 단위 10·50·100·500, 프리셋) → `✚ create` |
| rename canvas ▸ | 지금 캔버스의 이름 바꾸기: `✎ set name`(지금 이름이 채워진 입력) 또는 `🎲 random name`. id는 그대로 |
| delete ▸ | 삭제(확인 후, 되돌릴 수 없음). 목록에는 `이름 · id`로 보임 |
| resize canvas ▸ | 같은 크기 편집기로 현재 캔버스 크기 변경(위쪽 제한 없음, 가로·세로 `MIN_CANVAS` 64px 이상). 히스토리에 `tmp+NEW:0,0,1,1,…` → `tmp+CSZ:w,h` → `tmp+DEL` 세 줄로 기록되어 다른 편집처럼 커밋 전까지 대기하고, 실행 취소·탐색기 미리보기·압축·마이그레이션을 그대로 따릅니다. 세그먼트 좌표는 그대로라 줄여서 가려진 잉크는 다시 키우면 돌아옵니다. 같은 기록을 서버에서 바로 커밋하는 `POST /api/canvases/<id>/resize`도 있습니다 |
| continue on a new canvas (snapshot) | 현재 상태를 압축 스냅샷으로 새 캔버스(`<id>~n`)에 이어서 작업 |
| canvas → snippet | 모든 세그먼트를 z-순서대로 임시 합성(히스토리에는 기록 안 함)하고 잉크 영역(캔버스 안)으로 잘라 스니펫으로 저장 |

### virtual segment (가상 세그먼트, segment → ◌ virtual / ◌→▭ make common)

사용자 명세(원문 그대로):
```
  - virtual segment (가상 세그먼트)
    - 일반 세그먼트처럼 동작하나, 커밋 대상에 포함되지 않는 세그먼트. 주석을 작성하는 용도로 사용함.
      - 일반 세그먼트와 같은 세그먼트 원본 버퍼에 저장되며, 가상 세그먼트의 참조를 저장하는 가상 세그먼트 인덱스 버퍼를 통해 일반 세그먼트와 구분함.
    - 일반 세그먼트로 전환할 수 있으나 직접 호환되지는 않음. (일반 세그먼트와 가상 세그먼트 간 세그먼트 연산 불가)
      - 기본 세그먼트에도 자동으로 병합되지 않음.
    - 가상 세그먼트가 선택된 상태에서는 일반 세그먼트를 선택할 수 없음.
    - 가상 세그먼트가 선택된 상태에서 새로 생성되는 세그먼트는 가상 세그먼트로 지정됨.
```
추가 명세(원문 그대로):
```
    - 가상 세그먼트에서 발생한 변경 사항은 커밋 이후 diff stack의 바닥에 계속 남으며, 커밋 시점마다 rebase됨.
```
개정 명세 6b(Johnny의 답, 12월 21일): 가상 세그먼트는 따로 된 로컬 레이어이고, 그 변경은 히스토리 로그에 남지만 커밋할 때 보내지 않습니다. 히스토리 압축이 일어나면 가상 세그먼트도 스냅샷으로 rebase되지만, 메인 레이어와 분리된 별도의 오버레이 스냅샷으로 저장됩니다. 위 추가 명세의 "diff stack의 바닥" 문장은 이것으로 바뀝니다.

- 가상 레이어(`shared/virtual.js`의 `Layer`, 패드의 `S.vl`):
  - 상태는 오버레이 스냅샷(`snap`, `{segs, order}`) 위에 로컬 히스토리 로그(`steps`: 연산 하나가 한 걸음, 걸음마다 히스토리 로그 엔트리)를 커서(`cursor`)까지 적용한 것입니다.
  - 캔버스의 리비전(`S.revs`)에는 가상 세그먼트가 없습니다. 패드가 보여 주고 다루는 상태는 캔버스 위에 레이어를 얹은 것(`VS.overlay`, `work()`)입니다. 가상 세그먼트는 늘 일반 세그먼트 위에 그려집니다.
  - 원본은 일반 세그먼트와 같은 패드 원본 캐시에 둡니다.
- 연산: `applyLocal`이 항목을 종류대로 나눕니다. 가상 세그먼트를 쓰거나 만드는 항목은 레이어의 로그로, 나머지는 캔버스의 리비전으로 갑니다. 그래서 둘 다 들어 있는 한 번의 변경은 캔버스 리비전 하나와 레이어 걸음 하나가 됩니다.
- 커밋: 보내는 것은 캔버스의 작업뿐입니다(`commitSum` = `stateDiff(base, work)`, 연산 줄은 위 "로컬 리비전"의 **커밋**). 레이어의 로그는 보내지 않습니다. 출력단 디스플레이는 커밋된 상태만 보므로 가상 세그먼트를 보지 않습니다.
- 되돌리기: 레이어는 따로 되돌립니다. segment 메뉴의 `◌↶ undo virtual` · `◌↷ redo virtual`, 키보드 `Ctrl/⌘+Alt+Z` · `Ctrl/⌘+Alt+Shift+Z`(또는 `Ctrl/⌘+Alt+Y`). 되돌리기는 오버레이 스냅샷에서 로그를 커서까지 다시 적용하고, 새 걸음은 다시 하기 쪽을 비웁니다(분기 없음). 캔버스의 되돌리기(`Ctrl/⌘+Z`)는 레이어를 건드리지 않고, 커밋 단위 되돌리기와 메인 로그를 보는 히스토리 탐색기의 "set here"도 그렇습니다.
- 히스토리 탐색기에서 고르는 로그(명세: 탐색기에서 메인/로컬 버퍼 선택): 레이어가 있으면 탐색기 메뉴 끝에 `⇄ show the virtual layer log` / `⇄ show the main canvas log`가 나옵니다. 가상 세그먼트를 선택한 채 탐색기에 들어가면 레이어의 로그로 시작합니다.
  - 레이어의 로그: 단계 0은 오버레이 스냅샷, 단계 k는 로그의 k번째 걸음까지(`Layer.stateAt(k)`). 캔버스의 작업 상태 위에 그 단계의 레이어를 겹쳐 보여 줍니다. 되돌린 걸음은 `[undone]`으로 표시합니다.
  - "set here"는 레이어의 커서만 그 단계로 옮깁니다(`Layer.moveTo`). 그 뒤 걸음은 다시 하기 쪽에 남고, 아무것도 커밋하지 않습니다(레이어는 보내지 않음). 레이어의 로그를 보는 중에 FLIP하면 미리보기 없이 캔버스를 그대로 플립합니다.
- 접기(오버레이 스냅샷으로 rebase): 캔버스의 히스토리가 압축되면(받은 캔버스의 `compressCount`가 늘었거나, 캔버스가 `<id>~n`으로 옮겨 갔으면) 로그를 커서까지 오버레이 스냅샷 하나로 접습니다(`fold`, 되돌린 걸음은 버림). 로그가 1024줄(`HIST_SIZE`)을 넘어도 접습니다. 캔버스의 스냅샷과는 섞이지 않으므로 접은 뒤에도 공통 세그먼트가 되지 않습니다.
- 레이어는 그 캔버스를 따라갑니다: FLIP으로 받아오기와 동기화는 레이어를 그대로 두고, 캔버스가 새 캔버스로 이어지면(마이그레이션) 원본을 새 캐시로 옮겨 함께 갑니다. 다른 캔버스를 열면 빈 레이어로 시작합니다.
- 임시 버퍼(localStorage 또는 클라이언트 데이터 파일): `vlayer` = 오버레이 스냅샷, 로그(줄), 커서, 쓰는 원본(래스터 base64, 파생 래스터는 레시피). 새로 고쳐도 레이어와 그 로그가 돌아옵니다. 예전 패드의 바닥 패치(`floor`, `virtual`)는 오버레이 스냅샷으로 읽습니다.
- 파일로 내보내기(`.skbd`/`.sbml`)는 레이어의 지금 상태를 `virtual`로 넣고, 가져오면 레이어가 비어 있을 때 그것이 레이어의 오버레이 스냅샷이 됩니다.
- 섞을 수 없음: 한 항목(entry)이 가상 세그먼트와 일반 세그먼트를 함께 쓰면(merge, subtract, capture, z-order "below" 등) 그 변경 전체가 거부됩니다. 거부 알림은 "virtual and common segments cannot be used together". 한 번에 보내는 여러 항목 안에 종류가 다른 항목이 함께 있는 것은 됩니다(예: clear canvas).
- 새 세그먼트의 종류:
  - 무엇인가에서 만들어진 세그먼트는 그 재료와 같은 종류입니다(duplicate, capture, 지우개 조각).
  - 아무것도 없이 새로 만든 세그먼트는 가상 세그먼트가 선택되어 있으면 가상입니다(잉크, 텍스트, 도형, 그래프, 스니펫, create, attach 등).
  - 기본 세그먼트는 가상이 되지 않습니다.
  - 다시 적용(replay)할 때는 인덱스를 따릅니다.
- 선택:
  - 가상 세그먼트가 선택된 동안 select와 select add로 일반 세그먼트를 고를 수 없습니다. 알림이 뜹니다.
  - 일반 세그먼트가 선택된 상태에서 select add로 가상 세그먼트를 더할 수도 없습니다. select로 바꿔 고르거나 빈 곳을 탭해 해제합니다.
- 병합:
  - pre-merge 버퍼는 대상과 같은 종류만 합칩니다. 그래서 가상 세그먼트는 기본 세그먼트에 자동으로 합쳐지지 않습니다.
  - 커밋 직전의 병합은 캔버스 리비전 하나와 레이어 걸음 하나로 나뉩니다.
  - 아무것도 선택하지 않았을 때 지우개, extract, merge into default는 일반 세그먼트에만 작용합니다.
- 메뉴(segment):
  - `◌ virtual`: 두 모서리를 탭해 빈 가상 세그먼트를 만들고 선택합니다. 그 뒤 쓰는 잉크는 거기에 쌓입니다.
  - `◌→▭ make common`: 선택한 가상 세그먼트를 일반으로 바꿉니다. 그 세그먼트의 pre-merge 버퍼에 있는 것도 함께 바뀝니다. 레이어에서는 DEL 걸음 하나로 빠지고, 캔버스에는 같은 자리·같은 원본의 NEW 리비전 하나로 맨 위에 들어가 다음 커밋에 실립니다(원본은 커밋의 `sources`로 보냄). 두 쪽은 따로 되돌립니다.
  - `◌↶ undo virtual` · `◌↷ redo virtual`: 레이어의 되돌리기 · 다시 하기.
  - 캔버스에서 가상 세그먼트는 보라색 점선 테두리로 보입니다. 도구 배지는 `→ virtual segment`입니다.
- 테스트: `test/virtual.test.js`.

### segment dynamics (메뉴 패널 → dynamics, 또는 segment → dynamics ▸)

- 세그먼트의 기능을 넓히는 확장입니다. 인스턴스별 설정 `cfg.dynamics`(기본 켜짐)로 켜고 끕니다. 끄는 곳은 segment 메뉴의 `disable dynamics`이고, 같은 자리의 `enable dynamics`로 다시 켭니다. 꺼지면 dynamics 메뉴와 자동 선택이 사라집니다.
- **default segment**: id가 `default`인, 캔버스 크기의 빈 세그먼트입니다.
  - dynamics와 `cfg.defaultSeg`(기본 켜짐)가 켜져 있고 아무 세그먼트도 선택하지 않았으면 `primary()`가 `default`를 돌려줍니다. 그래서 잉크·글자(`ink: into selected`일 때)는 거기에 들어가고, 지우개는 그것만 지우며, resize/position/duplicate, to snippet, export segment도 그것을 대상으로 합니다.
  - **pre-merge-default 버퍼**(`S.preMerge`, `inkInto` / `inkPlace` / `flushPreMerge`): 다른 세그먼트를 선택하지 않은 상태에서 새로 만든 잉크·글자 세그먼트는 바로 `MRG`하지 않고 `NEW`만 남긴 채 id를 이 버퍼에 기록합니다. 커밋 시점에 버퍼의 (아직 있는) 세그먼트를 모두 `default+MRG:<id들>` **한 줄**로 default에 병합하고 버퍼를 비웁니다. 그래서 획 n개는 `MRG` n개 대신 1개가 되고, 출력단도 캔버스 크기 합성을 한 번만 합니다(획 30개: 커밋 엔트리 61 → 31+1, 최종 적용 중 서버가 막히는 시간 약 3.7초 → 0.06초).
    - default가 아직 없으면 그 커밋의 병합 직전에 `NEW default`(빈 캔버스 크기 래스터)로 만듭니다.
    - 지우개: 대상이 default이면 지우개가 닿은 버퍼의 세그먼트도 함께 지웁니다(대상마다 `NEW e…` + `SUB`). 첫 커밋 전이라 default가 아직 없으면 버퍼의 세그먼트만 지웁니다(따로 둔 그래프·첨부는 그대로). 수정(modify) 도구도 같습니다.
    - default 자체를 다루는 연산(이동, 크기, 복제, 겹침 순서, detach 등 `default`를 가리키는 엔트리)은 그 앞에 버퍼를 먼저 병합합니다. 그래야 default에 보이는 모든 잉크에 적용됩니다. clear default는 버퍼의 세그먼트도 지우고, merge all into default는 버퍼를 함께 합칩니다.
    - undo·clear·FLIP 재적용 등으로 사라진 세그먼트는 병합할 때 빠집니다. 버퍼는 임시 버퍼(stash)에 함께 저장되어 다시 열어도 이어집니다.
    - **선택한 세그먼트의 pre-merge 버퍼**: 세그먼트를 (명시적으로) 선택한 상태에서 새로 만든 잉크·글자 세그먼트도 바로 `MRG`하지 않습니다. `NEW`만 남기고, select add처럼 `S.sel`에 자동으로 더하며, 선택의 첫 세그먼트(대상) 버퍼에 id를 기록합니다. 커밋 때 버퍼마다 `<대상>+MRG:<id들>` 한 줄로 병합하고 비웁니다. 버퍼는 `S.preMerge = { 대상: [id…] }`(`shared/premerge.js`, 대상 `default`가 pre-merge-default 버퍼)이고, 기다리는 세그먼트가 다시 대상이 된 경우(그것을 선택하고 그음)에는 그 버퍼를 먼저 병합합니다. 대상을 다루는 연산은 그 앞에 버퍼를 먼저 병합하지만, 연산이 기다리는 세그먼트를 직접 가리키면(선택 전체의 merge, remove, capture, 겹침 순서 등) 자동 병합하지 않습니다. 지우개는 대상과 그 버퍼의 세그먼트를 함께 지웁니다. 이전 형식의 stash(배열)는 pre-merge-default 버퍼로 읽습니다.
      - 사용자 스펙 원문: "세그먼트를 선택한 상태에서 새로 생성된 세그먼트는 select add 기능을 통해 자동으로 선택되며, 커밋 시점에 자동으로 병합됨. 단, select add 기능이 명시적으로 선택되어 있지 않은 경우 새로운 세그먼트의 선택 표시는 보이지 않음"
      - 구현: 자동으로 더해진(버퍼에서 기다리는) 세그먼트는 `S.sel`에 그대로 남아 병합·삭제 등의 대상이 되지만, 그리는 선택(`PM.shownSel`)에서는 select add 도구를 고른 동안에만 보입니다. 선택의 첫 세그먼트는 늘 보입니다. 오버레이, FLIP 표시, segment 메뉴 제목이 같은 규칙을 따릅니다.
    - 커밋 전까지 버퍼의 획은 따로 된 세그먼트로 맨 위에 있고, 커밋 때 default의 겹침 위치로 들어갑니다(그 사이 따로 만든 그래프·첨부 위에 그은 획은 커밋 뒤 그 아래로 감 — 바로 MRG하던 때의 결과와 같음).
  - 도구 배지에 `→ default segment`가 붙습니다. 선택 상자는 그리지 않습니다.
- 메뉴 항목:

  | 항목 | 엔트리 |
  |---|---|
  | default segment: enabled/disabled | 설정만 (`cfg.defaultSeg`) |
  | clear default segment | `default+DEL` → `default+NEW`(현재 캔버스 크기, 맨 위) |
  | merge all into default segment | (없으면 `NEW default`) → `default+MRG:<다른 모든 세그먼트>` |
  | merge small segments into default | 긴 변이 `cfg.smallSeg`(기본 64px; 8–512 목록 또는 직접 입력) 이하인 세그먼트만 `MRG` |
  | detach default segment | `g…+DUP:default,x,y` → `g…+ORD:below,default` → `default+DEL` → `default+NEW`(빈 것, 맨 위). 기존 default가 같은 z-위치의 보통 세그먼트 `g…`가 되어 선택되고, 새 빈 default가 쓰임 |
  | put segment on top / bottom | 선택한 세그먼트들(없으면 default)에 `ORD:top` / `ORD:bottom`. 여러 개면 서로의 순서를 유지 |
  | capture into a new segment | 선택: 첫 번째 = 영역(마스크), 나머지 = 내용 → `c…+CAP:마스크,내용…`. 기존 세그먼트는 변하지 않고, 새 세그먼트가 선택됨 |
  | extract segment | 도구 `extract`: 왼쪽 위·오른쪽 아래를 탭 → 아래 순서 |

- extract 순서: 대상은 선택한 세그먼트, 선택이 없으면 그 영역과 겹치는 모든 세그먼트입니다.
  1. `f+NEW`: 영역을 꽉 채운 불투명 세그먼트를 만듭니다.
  2. `x+CAP:f,대상…`: 영역 안 내용을 새 세그먼트로 떼어 냅니다.
  3. 대상마다 `fK+DUP:f,x,y`와 `대상+SUB:fK`를 둡니다. `SUB`는 인자 세그먼트를 지우기 때문에 대상마다 f의 복제를 씁니다.
  4. `f+DEL`
  - 결과로 새 세그먼트 `x…`가 선택됩니다. 모두 한 번의 변경 묶음이라 되돌리기로 함께 취소됩니다.
- 캔버스 크기 세그먼트는 획마다 캔버스 크기의 파생 래스터를 만듭니다. 그래서 브라우저의 소스 캐시는 개수(160)와 함께 픽셀 용량(약 256 MB)으로도 오래된 것부터 비웁니다.

### 내보내기 / 가져오기 (메뉴 패널 → exchange, `shared/exchange.js`)

- 형식: sboard 자체 포맷 `.skbd`(JSON)와 `.sbml`(XML), 그리고 png, jpeg, webp, pdf.
  - **내보내기**는 모든 형식으로, 대상은 캔버스, 세그먼트, 스니펫입니다.
  - **가져오기**는 자체 포맷만 받습니다. 캔버스 파일은 새 캔버스가 되고, 스니펫 파일과 세그먼트 파일은 스니펫이 됩니다(세그먼트는 스니펫으로 변환). png/jpeg/webp/pdf는 **attachment 세그먼트**로만 들어옵니다.
- 문서 모델(두 인코딩이 같은 데이터를 담음): `{format, version: 1, kind, app: 'sboard', exportedAt, …}`.
  - `kind: 'canvas'`: `canvas {id, width, height, compressCount, version, cursor, created, migratedFrom, base {size, order, segs}, backup [줄], history [줄]}`, `segmentSources {common, default, virtual}`, `virtual {order, segs}`(패드 내보내기만), `sources {소스 id: base64 래스터 블롭}`, `attachments {미리보기 소스 id: {name, mime, size, data, obj?}}`(obj: segObj의 종류), `canvas.segObjMax`(segObj 지원 캔버스).
    - 소스는 타임라인에 필요한 것 전부입니다. 파생 소스(`d…`)는 히스토리의 레시피로 다시 계산할 수 없는 것(압축된 기본 스냅샷이 가리키는 것)과, 아래 세그먼트 원본 메타데이터가 가리키는 것을 넣습니다.
    - **세그먼트 원본 메타데이터** — 사용자 스펙 원문:
      ```
      - 캔버스를 skbd/sbml 형식으로 내보내는 경우, segment source garbage collection을 수행한 뒤 모든 일반/기본/가상 세그먼트 원본을 메타데이터에 추가하여 내보냄.
      ```
      - 구현: 서버 `canvasDoc`이 먼저 그 캔버스의 원본 GC(`Canvas.gc`, 메뉴의 clean up unreferenced sources와 같음)를 돌립니다. 그다음 `segmentSources {common: {세그먼트: 소스}, default: {…}, virtual: {…}}`에 커밋된 상태(커서 위치)의 세그먼트마다 원본 id를 종류별로 적고(id가 `default`면 기본, 나머지는 일반), 그 원본은 파생 소스라도 계산해서 `sources`에 넣습니다.
      - 가상 세그먼트는 패드에만 있으므로 패드가 넣습니다. 가상 세그먼트가 있으면 패드는 `.skbd`를 받아 작업 상태의 가상 세그먼트(커밋하지 않은 지금 모습)를 `virtual {order, segs}`와 `segmentSources.virtual`에 더하고, 원본은 내용 해시 id(`n…`)로 넣은 뒤(파생 래스터도 인코딩해서; 가져갈 캔버스에는 레시피가 없음) 고른 형식으로 다시 인코딩합니다. 가상 세그먼트가 없거나 MCP·API로 내보내면 `virtual`은 비어 있습니다.
      - 가져오기: 서버는 타임라인에 필요한 원본만 저장합니다(레시피로 다시 계산할 수 있는 파생 소스와 가상 세그먼트 원본은 저장하지 않음). 서버에는 가상 세그먼트가 없으므로 `virtual`은 무시하고, 패드가 파일을 직접 읽어 새 캔버스의 diff stack 바닥에 가상 세그먼트로 다시 놓습니다(원본 해시가 맞고, 커밋된 세그먼트와 id가 겹치지 않는 것만).
      - 검증: `segmentSources`와 `virtual`이 가리키는 원본은 파일의 `sources`에 있어야 합니다. 메타데이터가 없는 예전 파일도 그대로 읽습니다.
  - `kind: 'segment'`: `segment {id, canvas, x, y, w, h, src}`, `raster`, 첨부이면 `attachments`.
  - `kind: 'snippet'`: `snippet {name, store, comment, by}`, `raster`.
  - `.sbml`: `<sbml format version kind app exportedAt>` 아래 `<canvas …><base width height><seg id src x y w h/>…</base><backup><e>줄</e>…</backup><history>…</history></canvas>`, `<segment …/>`, `<snippet …/>`, `<raster encoding="base64">`, `<segmentSources><seg kind="common|default|virtual" id src/>…</segmentSources>`, `<virtual><seg id src x y w h/>…</virtual>`, `<sources><source id>`, `<attachments><attachment src name mime size>`. 읽기는 자체 소형 파서이며 DOCTYPE/엔티티 선언은 거부합니다.
- 서버 API (`.skbd`/`.sbml`만 만들고 읽습니다; 커밋된 상태 기준).
  - `GET /api/canvases/<id>/export?format=skbd|sbml` (sync/read)
  - `GET /api/canvases/<id>/segments/<seg>/export?format=…` (커밋된 상태에 없는 세그먼트는 404)
  - `GET /api/snippets/<name>/export?format=…&store=…`
  - 응답은 `Content-Disposition: attachment`입니다.
  - `POST /api/import {data, target?, id?, name?, store?}`: `target` 기본값은 문서 종류를 따릅니다(세그먼트 문서는 항상 스니펫).
    - 캔버스는 sys/canvas가 필요합니다. id는 요청한 id 또는 원래 id(`~k` 제거)이고, 겹치면 `_2`, `_3`…을 붙입니다. `version`은 0으로 새로 시작하고 `meta.importedFrom {id, exportedAt, format}`을 남깁니다. session 모드에서 범위가 제한된 인스턴스는 새 캔버스를 범위에 받습니다.
    - 검증: `n…` 소스는 내용 해시가 id와 같아야 합니다. 모든 래스터를 디코드해 보고, 기본 스냅샷 세그먼트의 모양, 타임라인 재적용, 필요한 소스의 존재, 첨부 내용과 MIME의 일치를 확인합니다. 실패하면 400이고 만들던 캔버스는 지웁니다.
    - 스니펫은 sync/write가 필요하고 내 저장소(일반 모드에서는 공용)에 저장합니다. 이름이 겹치면 `_2`…을 붙입니다.
- 그림 형식은 패드가 만듭니다.
  - 캔버스: 서버의 `render.png?max=8192`(흰 바탕)를 그대로 쓰거나(png), 브라우저 캔버스의 `toBlob`으로 jpeg/webp로 바꿉니다.
  - 세그먼트·스니펫: 래스터(투명 유지)를 같은 방식으로 바꿉니다.
  - jpeg와 pdf는 투명 부분을 흰색으로 채웁니다. `toBlob`이 요청한 형식을 내지 못하면(webp 미지원) 오류를 냅니다.
  - pdf: `pdfFromRGB`가 RGB를 FlateDecode 이미지로 담은 한 페이지 PDF를 만듭니다(1px = 0.75pt, 96dpi).
- **attachment 세그먼트**: 원본 파일과 미리보기 래스터로 이루어집니다.
  - 미리보기는 이미지를 캔버스의 60% 안에 맞춘 것(확대하지 않음)이거나, PDF의 경우 파일 이름 카드입니다. 패드가 그 래스터를 인코딩해 소스 id(`n…`)를 구하고 `POST /api/canvases/<id>/attachments {src, name, mime, b64}`(sync/write, 최대 32 MiB, 내용 스니핑이 MIME과 일치해야 함)로 원본을 올립니다. 그다음 미리보기를 `a…` 세그먼트의 NEW 엔트리로 추가합니다(선택된 세그먼트에 합치지 않음, 커밋 대기).
  - 원본은 캔버스의 `attachments/<src>.bin` + `<src>.json {name, mime, size, at}`에 미리보기 소스 id로 저장합니다. 그래서 POS/DUP/되돌리기를 따라가고, MRG/SUB/RSZ로 소스가 파생되면 보통 잉크가 됩니다.
  - `modelPayload.attachments`로 패드에 알립니다. `GET /api/canvases/<id>/attachments/<src>`로 원본을 내려받습니다.
  - gc는 도달할 수 없는 소스의 첨부를 지웁니다. 단, 아직 커밋 전일 수 있으므로 올린 지 하루가 지난 것만 지웁니다. 마이그레이션은 필요한 첨부를 새 캔버스로 복사합니다.
- **segObj 세그먼트** (명세 segObj mode): 세그먼트 자리에 파일을 두는 특수 세그먼트. attachment와 같은 저장소를 씁니다.
  - 캔버스 플래그: `POST /api/canvases {segObj: true | {maxBytes}}`로 만들 때만 켭니다(`meta.segObj = {maxBytes}`, 기본 16 MiB, 1 KiB–64 MiB). `POST /api/canvases/<id>/segobj {maxBytes}`(sys/canvas)로 한도만 바꿉니다. `modelPayload.segObj`, 캔버스 목록의 `segObj`(불). 마이그레이션은 플래그를 넘깁니다.
  - 형식(`shared/exchange.js` `OBJ_TYPES`, 종류 image·audio·video·text·pdf): 이미지 png·jpeg·bmp·gif·webp, pdf(내용 스니핑 `sniff`); 오디오 audio/mpeg·wav·opus·ogg·x-ms-wma·midi·aac·mp4(m4a), 비디오 video/mp4·quicktime·x-matroska·x-msvideo·webm(컨테이너 첫 바이트 `media(bytes)` → 될 수 있는 타입 목록; MP4·Ogg·EBML처럼 둘 이상이면 파일 이름 `mimeByName`이 고름); 텍스트 text/plain·text/markdown·application/xml(NUL 없는 UTF-8, 종류는 파일 이름 확장자). `objectMime(bytes, name)`, `objectType(bytes, mime)`. 재생 가능 여부는 보지 않습니다.
  - 패드가 카드 래스터(160×160, 종류 아이콘 + 이름 + 형식·크기)를 그려 소스 id를 구하고 `POST /api/canvases/<id>/objects {src, name, mime, b64}`(sync/write; 지원 없는 캔버스 403, 한도 초과 413, 내용이 MIME과 다르면 400)로 파일을 올린 뒤, 카드를 `o…` 세그먼트의 NEW로 추가합니다. 파일은 `attachments/<src>.bin` + `.json {…, obj: 'image'|'text'}`. 파일은 렌더링하지 않고 카드만 그립니다.
  - 봉인(`core` `ctx.sealed(src)`): 서버 커밋과 패드의 `applyLocal`이 segObj 소스를 쓰는 RSZ·MRG·SUB·CAP을 거부합니다(코드 `sealed`). POS·DUP·ORD·DEL은 됩니다. 패드는 segObj가 선택돼 있어도 새 잉크를 거기에 미리 병합하지 않습니다(자유 세그먼트).
  - 보기: 패드의 `open segObj`(`showObject`)가 원본을 받아 화면 가득 보여 줍니다(이미지 `<img>`, 오디오 `<audio>`, 비디오 `<video>`, pdf `<iframe>`, 텍스트 `<pre>`의 textContent, 첫 4 MiB). blob URL의 타입은 `safeType`: 미디어·pdf는 그대로, 텍스트는 `text/plain`, 그 밖은 `application/octet-stream`(내려받기만)이라 파일 속 페이지나 스크립트가 이 사이트로 실행되지 않습니다. 원본 내려받기 응답은 `Content-Disposition: attachment`와 `X-Content-Type-Options: nosniff`.
  - 한도를 넘은 segObj(한도를 나중에 낮춘 경우): 열기와 witmed 편집 대신 `objectToVirtual`이 원본을 내려받고 그 파일을 연결한 가상 segObj 카드를 (x+24, y+24)에 놓습니다.
  - GC: segObj 캔버스는 커밋이 적용되고 마지막 GC에서 800ms가 지났으면 segment source GC를 돌립니다(첨부·segObj 파일의 하루 유예는 그대로).
  - 내보내기·가져오기: `canvas.segObjMax`, `attachments[src].obj`(`.sbml`은 `segObjMax`·`obj` 속성). 가져오면 플래그와 파일이 돌아옵니다.
  - 카드 래스터에는 내용 해시의 64비트를 아래쪽 띠로 직접 써 넣습니다(글자 `#해시6자`와 함께). 그래서 이름·크기가 같아도 내용이 다르면 카드(소스 id)가 다릅니다. 서버는 같은 카드에 다른 파일을 올리면 409로 거절합니다.
  - 텍스트 segObj의 witmed 편집: `editObject(seg)`가 파일을 받아 witmed에 `doc {name, ext, text, save}`로 엽니다(텍스트 segObj를 선택한 채 ⌨ witmed를 눌러도 같음). `Shift+S`에서 같은 이름이면 `saveObject(seg, text)`: 새 파일과 새 카드를 올리고 같은 세그먼트 id로 `DEL` + `NEW`(같은 자리) 한 리비전을 만듭니다. 커밋 대기이며 되돌리기로 이전 카드·파일로 돌아갑니다. 다른 이름은 패드 파일로 저장합니다.
  - **가상 segObj**: 형식 밖의 파일이나 한도를 넘는 파일. 카드는 가상 레이어의 세그먼트(커밋 안 됨)이고, 기록 `{name, mime, size, hash, vid?, canvas?, rev?, path?}`(hash = `core.hashBytes`)을 패드가 카드 소스 id로 `STORE` 항목 `vobjs`(`{캔버스 id: {소스 id: 기록}}`, 데이터 저장 방식을 따름)에 둡니다. `saveVobjs`는 가상 레이어(스냅샷·로그·상태)가 쓰는 소스의 기록만 남깁니다. 카드는 `isObjSrc`에 들어가 봉인되고 잉크도 받지 않습니다. 카드 테두리는 점선, 해시 띠 색이 달라 같은 파일의 segObj 카드와 소스 id가 겹치지 않습니다.
    - 서버 사본(`vobjs/<vid>.bin` + `.json {name, mime, size, hash, rev, at}`, vid `v` + 12자): `GET /api/canvases/<id>/vobjs`(sync/read) → `{canvas, max, items}`; `POST /api/canvases/<id>/vobjs`(sync/write, segObj 캔버스만) 본문은 파일 그대로(JSON·Content-Encoding 없음, 415), 이름은 `X-SB-Name`(URI 인코딩), 스트리밍으로 디스크에 쓰고 `SB_VOBJ_MAX`(기본 512 MiB, 413)까지 → 기록(201); `POST .../vobjs/<vid>` 같은 자리 교체(rev + 1, 이전 파일은 사라짐); `GET .../vobjs/<vid>` 내려받기만(`application/octet-stream`, `nosniff`, `attachment`, `X-SB-Rev`, `X-SB-Hash`); `DELETE .../vobjs/<vid>`(sys/segment). 버전 관리와 GC는 없습니다.
    - 연결: 카드는 이 세션에 연결된 파일(`S.vobjFiles`, 올린 파일·내려받은 파일·`link the file on this device…`로 고른 같은 해시의 파일)만 엽니다. `path`는 사용자가 적는 기기 경로(기억용; 브라우저는 경로로 열지 못함). `open with this device's app`은 `safeType`의 blob을 새 탭으로(그 밖의 형식은 내려받기). 내려받을 때 서버 rev·해시가 기록과 다르면 카드를 새 기록으로 다시 그립니다(`recard`: 같은 id로 `DEL` + `NEW`, 가상 레이어).
    - 내보내기: 패드의 `addVirtual`이 `virtual.segs[id].vobj`에 기록을 JSON 문자열로 넣고(`.sbml`은 `vobj` 속성), `restoreVirtual`이 돌려놓습니다. 파일은 들어가지 않습니다.
  - 아직 없음: plc.

### 뷰포트 (메뉴 패널 → viewport)

캔버스의 일부를 확대해 화면을 구성합니다. 뷰포트는 화면 구성일 뿐 히스토리에는 기록되지 않으며, 캔버스를 바꾸면 꺼집니다.

| 항목 | 동작 |
|---|---|
| enable viewport ▸ | 크기 편집기(증감 단위 step + −/+ 버튼, 숫자 입력도 가능, 16px–캔버스 크기)로 크기를 정한 뒤 **⌖ place** → 캔버스를 탭해 좌상단 마커를 배치하면 그 지점부터 뷰포트 생성 |
| resize viewport ▸ | 같은 크기 편집기로 크기 변경 (좌상단 유지, 캔버스 밖으로 나가면 안쪽으로 맞춤) |
| set viewport position | 뷰포트를 잠시 끄고 전체 캔버스(이전 뷰포트는 파란 점선)를 보여 준 뒤, 새 좌상단 마커를 탭하면 같은 크기로 다시 생성. 배치 중 다른 도구를 고르면 취소되고 이전 뷰포트로 복귀 |
| disable viewport | 원래 시점(캔버스 전체)으로 복귀 |

- 뷰포트가 켜져 있으면 펜 입력 좌표도 뷰포트 기준으로 매핑되어 확대된 상태로 그릴 수 있습니다 (local-cached/dedicated에서는 입력 영역이 뷰포트로 좁혀지는 효과).
- 커밋·플립 때 함께 보내는 UI 상태에 뷰포트가 들어가므로, 출력단 디스플레이도 같은 영역을 확대해 보여 줍니다.

#### auto viewport (자동 뷰포트, 메뉴 패널 → viewport → ⚡ auto viewport)

사용자 명세(원문 그대로):
```
  - auto viewport (자동 뷰포트)
    - viewport 기능을 빠르게 호출하고 입력 조건을 쉽게 수정하기 위한 동적 프리셋 기능.
    - 1/2의 거듭제곱(2의 음의 거듭제곱)을 단위로 하는 스케일을 모든 하위 기능이 공통적으로 사용함.
    - 다음과 같은 기능 제공
      - create viewport (on configured anchor point: top/bottom + left/right) + set viewport scale (for each of horizontal and vertical length; 1/K of the current canvas size: K = 1, 2, 4, 8, 16, 32, 64)
      - scroll viewport (in horizontal/vertical direction, overlap with the previous viewport area, by 1/K: K = 2, 4, 8)
      - resize viewport (set viewport scale from canvas size, both horizontally and vertically, by: <same as scales supported by: create viewport>)
      - modify viewport geometry (set viewport scale from current viewport size, both horizontally and vertically, by: <same as scales supported by: create viewport>)
      - set anchor point (to: top/bottom + left/right)
```
- 구현: 계산은 `shared/ui.js`(`AUTO_VP` = 배율 `SCALES` 1·2·4·8·16·32·64, 겹침 `OVERLAPS` 2·4·8, `ANCHORS`; `vpCreate`, `vpResize`, `vpScale`, `vpScroll`, `vpFit`), 메뉴는 `client/app.js`의 `autoViewportMenu`. 설정은 `cfg.autoVp = {kx, ky, k, anchor}`(기본 1/2 × 1/2, 겹침 1/4, 왼쪽 위)로 기억됨.
- 동적 프리셋: `W 1/K`·`H 1/K`·`overlap 1/K` 칸은 누를 때마다 다음 값으로 돌고, 동작 칸(create, resize, modify, scroll)은 그 값을 바로 씀. 메뉴 제목에 지금 기준점과 배율이 보임.
- create: 캔버스 크기의 1/kx × 1/ky, 캔버스의 기준점 모서리에 배치. resize: 캔버스 크기의 1/kx × 1/ky. modify geometry: 지금 뷰포트 크기의 1/kx × 1/ky. 둘 다 뷰포트의 기준점 모서리(예: 오른쪽 아래면 x+w, y+h)를 그대로 둠.
- scroll: 새 영역이 이전 영역과 그 길이의 1/k만큼 겹치게(이동량 = 길이 × (1 − 1/k)) 가로·세로로 옮김. 캔버스 밖으로 나가지 않으며, 이미 가장자리면 알림만 띄움.
- 모든 결과는 정수 px, 1px 이상, 캔버스 안(`vpFit`). 테스트: `test/autovp.test.js`.

#### quiver (quick function history, 캔버스 아래쪽 가운데)

사용자 명세(원문 그대로, 2026-12-20):
```
- quiver (quick function history)
  - 여러 기능을 번갈아 사용하는 상황에서 생산성을 향상시켜 주는 기능
  - 현재 선택한 기능과 펼치기 버튼을 화면 하단 가로로 긴 버튼에 표시하며, 이 버튼을 누르면 해당 기능으로 즉시 전환할 수 있음.
  - 버튼 영역 양쪽 끝에 위치한 펼치기 버튼을 클릭하면 영역(그림(그리기), 그림 도구(선, 도형, 텍스트), 캔버스/세그먼트 (dynamics 포함), 뷰포트, 교환, 계산)별로 마지막으로 사용한 기능을 표시해 주며, 클릭하면 즉시 전환할 수 있음. 추가적으로, 실행 취소/다시 실행 기능은 메뉴에 항상 표시됨.
  - 펼쳐진 메뉴는 기능을 선택하거나 펼치기 버튼을 다시 클릭하면 접힘.
```
- 기능 = 메뉴 패널에서 고른 항목 중 **일을 하는 항목**: 도구 선택, 켜기/끄기, 값 고르기, 동작. 하위 메뉴를 여는 항목, `◀ back`, 6키 키보드, 히스토리 탐색기 칸은 기록하지 않음.
- 영역: 첫 화면에서 연 메뉴로 정함(`AREA_OF_MENU`): draw → 그림, line·shape → 그림 도구(첫 화면의 text 도구도), segment·canvas·dynamics → 캔버스 / 세그먼트, viewport → 뷰포트, exchange → 교환, calc → 계산. 영역이 없는 메뉴(settings 등)와 첫 화면의 undo·redo·history는 기록하지 않음.
- 영역마다 마지막 기능 하나(`quiver.last`), 가장 최근 것이 현재 기능(`quiver.current`). 항목은 "그 항목이 있던 메뉴 + 라벨 첫 줄"로 기억하고, 표시·실행할 때 그 메뉴를 다시 만들어 지금 라벨·켜짐 상태·동작을 씀. 기록은 패드를 연 동안만 유지.
- UI(`client/index.src.html`의 `#quiver`): 캔버스 아래쪽 가운데 긴 버튼(`#q-main`, 현재 기능 이름, 켜져 있으면 강조 색, 기록이 없으면 지금 도구 이름), 드로어가 열려 있으면 그 위. 양 끝의 펼치기 버튼(`#q-l`, `#q-r`). 펼치면 버튼 위에 4열 타일(`#qdrop`): 여섯 영역(쓰지 않은 영역은 흐리게, 누를 수 없음) + undo + redo. 타일을 누르거나 펼치기 버튼을 다시 누르면 접힘. 키보드·탐색기 중에는 숨김.
- quiver에서 실행할 때 항목 자체의 `back`(값 고르기 메뉴가 스스로 닫는 동작)은 무시해서, 지금 열려 있는 메뉴가 닫히지 않음. quiver의 기능은 메뉴의 확대·확인 단계 없이 바로 실행. 구현: `client/app.js`의 `quiverRun`/`quiverUse`/`renderQuiver`. 테스트: `test/quiver.test.js`.

### data storage model (클라이언트 데이터 저장 방식, settings → data storage)

사용자 명세(원문 그대로):
```
  - data storage model (클라이언트 데이터 저장 방식, 두 가지 중 선택 가능)
    - file-oriented: 서버가 저장하지 않는 클라이언트의 모든 데이터는 sbml 형식의 파일로 저장됨. 웹 브라우저 데이터에 이 파일의 위치를 저장하고 자동으로 읽어올 수 있으며, 메뉴의 저장 버튼을 클릭하여 해당 클라이언트의 sbml 파일을 다운로드할 수 있음.
    - cache-oriented: 웹 브라우저 데이터에 모든 클라이언트 데이터가 저장됨.
```
- 대상: 패드(인스턴스별)가 서버에 두지 않는 데이터입니다.
  - 설정 `cfg`
  - 임시 버퍼 `stash`: 커밋하지 않은 작업, pre-merge 버퍼, 가상 세그먼트 인덱스와 diff stack 바닥
- 대상이 아닌 것:
  - 서버에 있는 테마 프리셋의 캐시
  - 화면 언어(`sboard.lang`, 세 앱이 함께 씀)
  - quiver 기록(패드를 연 동안만)
- 구현: `client/store.js`(`SBStore`). 앱은 `STORE.get/set('cfg' | 'stash')`만 씁니다.
  - 저장 방식(`sboard.storage[@인스턴스]`)과 파일 위치(IndexedDB `sboard`/`handles`의 파일 핸들)는 늘 브라우저에 둡니다. 나머지가 어디 있는지 알려 주는 값이기 때문입니다.
- **cache-oriented**(기본): 모든 항목을 localStorage에 둡니다. 예전과 같습니다.
- **file-oriented**:
  - 모든 항목을 .sbml 파일 하나에 둡니다. `kind="client"` 문서이고, 항목마다 `<item key=".." type="json">`입니다(`shared/exchange.js`).
  - 브라우저에는 파일 위치만 남고 localStorage의 항목은 지웁니다.
  - 다음 방문 때 패드는 연결하기 전에 파일을 읽습니다(`STORE.ready`). 파일의 설정이 어느 캔버스를 열지도 정하기 때문입니다.
  - 브라우저가 권한을 다시 물으면 "패드를 탭하면 다시 엽니다" 알림을 띄우고, 다음 탭에서 권한을 요청해 읽습니다.
  - 읽기 전에 바뀐 항목은 더 새로운 것으로 보고 그대로 둡니다(`merge`).
  - 바뀐 항목은 0.3초 뒤 파일에 씁니다(한 번에 하나씩).
  - 임시 버퍼는 작업이 바뀔 때마다(1초 주기 확인) 파일로 옮깁니다. 페이지가 닫힐 때 비동기 쓰기가 끝나지 못할 수 있기 때문입니다.
- 메뉴(settings → `data storage ▸`):
  - `cache-oriented: keep it in this browser`: 항목을 브라우저로 복사합니다. 파일은 그 자리에 둡니다.
  - `file-oriented: new data file…`: 저장 위치를 고르면 지금 항목을 씁니다.
  - `file-oriented: open a data file…`: 전에 만든 파일을 고르면 그 내용이 지금 설정과 임시 버퍼를 대신합니다. 클라이언트 데이터 파일이 아니면 아무것도 바꾸지 않습니다.
  - `reopen <파일>`
  - `💾 save: download the client data (.sbml)`: 저장 버튼입니다. 두 방식 모두에서 지금 데이터를 파일로 내려받습니다.
- 브라우저 제한:
  - file-oriented는 File System Access API(Chrome, Edge 등 Chromium)가 필요합니다. 없는 브라우저에서는 안내만 보이고 cache-oriented로 동작합니다.
- 서버: `POST /api/import`는 client 문서를 받지 않습니다(400).
- 테스트: `test/store.test.js`.

### 입력단 모드

| 모드 | 패드 캔버스에 보이는 것 |
|---|---|
| `integrated` | 실시간 프리뷰 + 출력단 기능 (일반 화이트보드처럼) |
| `synced` | 커밋된 변경사항만 (커밋 즉시, 출력단과 같은 모습) + 마지막 **FLIP** 시점의 라인 기준점·세그먼트 지오메트리 임시 마커. 커밋 전 획·그리는 중인 획·도구 배지는 표시 안 함 |
| `local-cached` | 펜이 닿은 궤적만 펜 반지름 굵기의 점·선으로 실시간 표시 (**clear** 탭/길게 누르기로 모두 지움, 커밋해도 유지). 출력단 내용은 동기화하지만 보이지 않음 |
| `dedicated` | 아무것도 없음 (디지타이저처럼 입력만) |

- 메뉴 표시: integrated·synced는 접을 수 있는 팝업 메뉴(캔버스 위), local-cached·dedicated는 별도의 작은 메뉴 화면(캔버스 옆, 실시간)입니다. 메뉴는 패드에서 바로 그려지므로 synced 모드에서도 FLIP 없이 바뀝니다. `applyPanels()`가 렌더 시작 때 모드에 맞춰 `menu-popup`을 정합니다.
- 히스토리 탐색기 미리보기는 integrated/synced 패드에만 그려지고, local-cached/dedicated에서는 FLIP으로 출력단에서 확인합니다.

### 입력단 인스턴스 (메뉴 패널 → settings → instance)

입력단은 여러 인스턴스로 나눠 띄울 수 있습니다. 인스턴스의 생성·종료·이름 변경은 캔버스 히스토리에 기록되지 않습니다 (서버의 `data/instances.json`에만 저장).

| URL | 동작 |
|---|---|
| `/` | **루트 인스턴스**. FLIP(및 커밋 후 자동 플립)이 출력단 화면에 반영되는 유일한 인스턴스 |
| `/inst` | 새 인스턴스를 만들고 `/<코드>`로 리다이렉트. 코드 = 음식 이름 영단어 1개 + 숫자 4자리 (예: `mango4821`), 활성 인스턴스끼리 중복 없음 |
| `/<코드>` | 해당 인스턴스의 패드. 종료됐거나 없는 코드면 404 |
| `/<코드>/term` | 해당 인스턴스를 종료하고, 이 브라우저에 남은 그 인스턴스의 설정·임시 버퍼를 지움. 루트(`/term`)는 종료할 수 없음 |

- 모드·도구 설정·마지막 캔버스·커밋 전 임시 버퍼(stash)는 인스턴스별로 따로 저장됩니다 (`localStorage`의 `sboard.cfg@<코드>` 등; 루트는 기존 키 그대로).
- 루트가 아닌 인스턴스도 캔버스를 읽고 커밋할 수 있지만, 커밋해도 출력단이 자동으로 넘어가지 않고 FLIP은 그 패드 안에서만 동작합니다 (서버는 인스턴스의 `/api/flip`을 403으로 거절).
- 종료된 인스턴스의 요청은 410으로 거절되며, 열려 있던 패드는 다음 동기화 때 종료 안내를 띄우고 입력을 멈춥니다.
- 메뉴의 instance 항목에서 이름 변경, 새 인스턴스 열기, 인스턴스 목록 이동, 현재 인스턴스 종료를 할 수 있습니다.
- API: `GET /api/instances`, `GET /api/instances/<코드>`, `POST /api/instances/<코드>` `{name}`.

### 권한 (비밀번호 + capability)

**비밀번호**
- 인스턴스(루트 포함)에는 비밀번호를 걸 수 있습니다 (메뉴 패널 → settings → instance → password).
  - 인스턴스는 자기 비밀번호를, 루트는 모든 인스턴스와 루트 자신의 비밀번호를 설정·해제할 수 있습니다.
- 서버에는 평문이 저장되지 않습니다. `data/cred/<코드>.json`(루트는 `root.json`)에 무작위 솔트와 scrypt 해시만 들어갑니다.
- 비밀번호가 있으면:
  - **진입**: `/<코드>`(또는 `/`)가 gas2-mdl 로그온 화면(아래 gas2-mdl 절)(비밀번호 입력)을 띄웁니다. 맞게 입력하면 세션 쿠키 `sb_<코드>`가 발급됩니다. 세션은 서버 메모리에만 있어서 서버를 재시작하면 다시 로그인해야 합니다.
  - **종료**: `/<코드>/term`이 비밀번호를 묻습니다. 패드 메뉴로 종료할 때도 마찬가지입니다.
- 패드 키보드로 비밀번호를 입력할 때는 `•`로 가려집니다.

**capability** — 인스턴스마다 켜고 끄며, 루트에서만 바꿀 수 있습니다 (메뉴 패널 → settings → instance → instances → <코드> → capabilities).

| capability | 허용 범위 |
|---|---|
| `sync/read` | 출력단 내용 fetch: 캔버스 목록·상태·렌더 PNG, 스니펫 읽기 |
| `sync/write` | 출력단에 commit (gc, 스니펫 저장·삭제 포함). 세그먼트 이동(POS)과 그만큼의 undo/redo는 이것만 있으면 됨 |
| `sys/segment` | 세그먼트 생성/삭제/크기 조정/병합 — NEW·DUP·DEL·RSZ·MRG·SUB·CAP 엔트리 |
| `sys/canvas` | 캔버스 생성/크기 조정 — 새 캔버스, CSZ(크기 조정용 임시 세그먼트 NEW/DEL 포함), 새 캔버스에서 계속하기 |
| `sys/destructive` | 캔버스 삭제, 다른 인스턴스를 비밀번호 없이 강제 종료 |

- 커밋에 필요한 권한은 새 엔트리와, 커서 이동으로 적용되거나 취소되는 기존 엔트리를 모두 따져서 정합니다. 예를 들어 NEW를 undo하면 세그먼트가 지워지므로 `sys/segment`가 필요합니다.
- `ORD`(z-순서)는 `POS`처럼 `sync/write`만 필요합니다.
- 루트는 모든 권한을 가집니다. 디스플레이 플립, 서버 설정, 권한 변경은 루트만 할 수 있습니다.
- 새 인스턴스가 처음 받는 권한은 루트에서 정합니다 (new-instance capabilities). 기본값은 `sys/destructive`를 뺀 나머지입니다.
- 요청은 `X-SB-Instance` 헤더(또는 JSON 본문의 `instance`)로 인스턴스를 밝히고, 헤더가 없으면 루트로 취급합니다.
  - 그래서 **권한 제한이 실제로 효과가 있으려면 루트에 비밀번호를 걸어야 합니다.** 그렇지 않으면 누구나 헤더를 빼고 루트로 요청할 수 있습니다.
  - 같은 이유로 새 인스턴스 기본 권한도 함께 낮춰 두는 것이 좋습니다.
- **디스플레이 잠금**: 루트에 비밀번호가 있으면 자동으로 켜지고, 그동안은 끌 수 없습니다. 비밀번호가 없으면 확인할 것이 없으므로 꺼져 있습니다(`/api/info`의 `displayLocked`).
  - 잠기는 것: `/display` 페이지(로그인 안 된 브라우저에는 gas2-mdl 로그온 화면을 "출력 화면은 루트 인스턴스의 비밀번호로 잠겨 있어요" 안내와 함께 401로 보냄), 프런트 버퍼 `GET /api/display`, 이벤트 `GET /api/events`(둘 다 401). `/api/info`는 열려 있지만 `front`는 `null`입니다.
  - 디스플레이는 루트 패드와 같은 루트 세션 쿠키 `sb_root`를 씁니다. 한 브라우저에서 한 번 로그인하면 둘 다 열립니다.
  - 세그먼트 원본 `GET /api/canvases/<id>/src/<소스>`는 다른 캔버스 API와 같이 `sync/read`와 캔버스 범위를 확인합니다. 디스플레이는 루트로, 패드 인스턴스는 자기 권한으로 읽습니다.
  - 루트 비밀번호를 설정하거나 바꾸거나 지우면, 서버가 기다리던 디스플레이 이벤트 요청에 모두 바로 답합니다. 다시 묻는 디스플레이가 401을 받으면(서버 재시작으로 세션이 사라진 경우도 같음) 페이지를 새로 불러와 로그인 페이지로 바뀝니다. 원본을 읽다 401을 받아도 마찬가지입니다.
  - 루트에 비밀번호를 걸면, 디스플레이 페이지의 flip·auto-flip 버튼은 그 브라우저에서 루트로 한 번 로그인(`/` 접속)해야 동작합니다.
- API:
  - `POST /api/login` `{instance|null, password}`
  - `GET /api/whoami`
  - `POST /api/instances/<코드>/caps` `{caps}`
  - `POST /api/instances/<코드|root>/password` `{password|null}`
  - `POST /api/instances/<코드>/term` `{password}` 또는 `{force: true}`
  - `POST /api/settings` `{instanceCaps}`

### session 모드 (skbd-session)

계층형 협업을 위한 확장입니다. 루트만 켜고 끕니다 (메뉴 패널 → settings → instance → session mode, `POST /api/settings {sessionMode}`). 켜져 있는 동안 아래 규칙이 위 capability 모델을 대신하고, 끄면 일반 모드의 capability가 그대로 다시 적용됩니다.

**역할 태그 기반 접근 관리**
- 역할 = `{caps, scope}`. `scope`는 접근 가능한 캔버스 id 목록이며 `*`는 모든 캔버스입니다. 마이그레이션된 캔버스 `id~k`는 `id`와 같은 범위로 봅니다.
- **role space**: 인스턴스의 역할은 `data/cred/role/<코드>.json` `{preset, caps, scope, by, at}`에 저장됩니다.
  - 역할을 할당할 때 생기고, 인스턴스가 종료되면 지워집니다.
  - role space가 없는 인스턴스는 권한도 캔버스도 없습니다. 루트는 항상 모든 권한·모든 캔버스입니다.
- **역할 빌드** (`POST /api/roles` `{name, commits, override}`, 미리보기는 `POST /api/roles/preview`)
  1. 빈 임시 role space에서 시작합니다.
  2. `commits`: source role tag를 커밋 단위로 병합합니다. 병합은 합집합이라 이미 들어간 항목은 빠지지 않습니다.
     - source tag: `cap:<capability>`, `canvas:*`, `canvas:<id>`(빌더 범위 안의 캔버스만 목록에 나옴), 저장된 프리셋 id. 목록은 `GET /api/roles`.
  3. `override` `{add:{caps,scope}, remove:{caps,scope}}`: 임의로 더하고 뺍니다. `*`는 통째로만 뺄 수 있습니다 ("모든 캔버스 중 X만 제외"는 표현하지 않음).
  4. **권한 마스킹**: 빌더 인스턴스가 가지지 않은 capability와 캔버스를 모두 제거합니다. 빌더 범위가 `*`가 아니면 역할의 `*`는 빌더 범위로 바뀝니다. 응답의 `dropped`에 제거된 항목이 나옵니다.
  5. `data/cred/role/presets/<빌더 이름>_<역할 이름>.json`으로 저장합니다. 빌더 이름은 인스턴스 이름(없으면 코드, 루트는 `root`)이고, 이름들은 문자·숫자·`-`만 남깁니다.
     - 같은 id가 있으면 만든 인스턴스(또는 루트)만 덮어쓸 수 있습니다 (그 밖에는 409).
- **할당**: `POST /api/instances/<코드>/role` `{role: 프리셋 id | null}`.
  - 직계 하위 인스턴스에만 할 수 있습니다.
  - 서버에 등록된 어떤 프리셋이든 고를 수 있고, 할당하는 인스턴스의 역할로 다시 마스킹한 결과가 role space에 복사됩니다.
  - 프리셋을 지워도(`DELETE /api/roles/<id>`, 만든 인스턴스 또는 루트) 이미 할당된 역할은 그대로입니다.
- 캔버스 범위는 캔버스를 다루는 모든 API(목록, 상태, 커밋, 크기 조정, gc, migrate, 렌더, 삭제, 캔버스에서 스니펫 저장)에 적용됩니다.
  - 범위가 정해진 인스턴스가 캔버스를 만들면 그 캔버스가 자기와 상위 인스턴스들의 role space 범위에 추가됩니다.
  - 캔버스를 지우면 모든 role space와 프리셋의 범위에서 빠집니다.

**인스턴스 계층 구조**
- 루트는 모든 인스턴스의 직계 상위입니다. 그 밖에 인스턴스마다 실질적 직계 상위(`instances.json`의 `parent`)가 최대 하나 있습니다. 그래서 직계 상위는 최대 2개입니다.
- 생성: `POST /api/instances` `{parent?, role?, name?}`.
  - 루트는 `parent`로 아무 인스턴스 밑에나 만들 수 있습니다.
  - 인스턴스는 `sys/destructive`가 있을 때 자기 직계 하위만 만들 수 있습니다.
  - `/inst`는 루트의 생성으로 취급되며, session 모드에서는 루트 로그인이 필요합니다.
- 위임: `POST /api/instances/<코드>/parent` `{parent: 코드 | null}`.
  - 직계 상위(루트 또는 실질적 상위)가 하위 인스턴스의 실질적 상위를 바꿉니다.
  - 자기 자신이나 자기 하위 밑으로는 옮길 수 없습니다 (순환 방지).
- 종료: `POST /api/instances/<코드>/term`, 또는 `/<코드>/term` 페이지(루트로 취급).
  - `sys/destructive`를 가진 **직계 상위**만 할 수 있습니다. 비밀번호를 넣거나 `force`를 써도 이 규칙은 그대로입니다.
  - 그 밖의 요청은 403으로 거절됩니다 (명세의 "무시"). 자기 자신을 끝내는 것도 범위 밖으로 봅니다.
  - 종료되면 role space와 개인 스니펫 보관함이 지워지고, 그 직계 하위는 실질적 상위가 없어져 루트 바로 밑으로 갑니다. 종료된 인스턴스가 만든 프리셋은 남습니다.
- `GET /api/instances`는 모두를 나열하지만, 역할·비밀번호 여부 같은 세부는 자기 자신과 직계 하위에만 붙습니다 (나머지는 code, name, parent).
- `GET /api/whoami`에 `sessionMode`, `scope`, `parent`, `role`, `children`이 추가됩니다.

**스니펫 저장소**
- 인스턴스별 보관함은 `data/snippets/<코드>/`이고, 루트는 `data/snippets/root/`입니다.
  - 자기 보관함과 직계 하위 인스턴스들의 보관함을 볼 수 있습니다. 루트는 모든 보관함을 봅니다.
  - 저장은 자기 보관함에만 할 수 있습니다.
- **공용 보관함**은 `data/snippets/` 자체로, 일반 모드의 스니펫 저장소와 같은 곳입니다.
  - `POST /api/snippets/<이름>/publish` `{store?, comment?, as?}`로 자기 것이나 직계 하위의 스니펫을 복사해 공개합니다.
  - 코멘트는 `<이름>.json` `{comment, by, from, at}`에 따로 저장되므로 일반 모드 목록과 충돌하지 않습니다.
  - 같은 이름이 있으면 공개한 인스턴스(또는 루트)만 덮어쓰고 지울 수 있습니다.
- 보관함 지정: `GET /api/snippets/<이름>?store=<코드|root|public>`, DELETE도 같은 쿼리. 지정하지 않으면 session 모드에서는 자기 보관함, 일반 모드에서는 공용 보관함입니다.
- `GET /api/snippets` 항목에는 `store`가 붙고, 공용 항목에는 `comment`, `by`가 붙습니다.
- 접근 제어가 필요한 내용은 공용 보관함이 아니라 범위가 정해진 캔버스에 둡니다.

## witmed (windowed-input text mode editor, `shared/witmed.js`)

> **현재 상태 (명세 4a)**: witmed는 패드 안에서 돕니다. 메뉴 → ⌨ witmed가 패드 위에 편집기 화면(`#witmed`, `client/witmed.js`의 `SBWitmedUI.open`)을 엽니다. 편집은 DOM 없는 모델 `SBWitmed`(`shared/witmed.js`, 브라우저 `self.SBWitmed`, node `module.exports`), 구문 강조는 `SBSyntax`(`shared/syntax.js`), 문구는 `shared/i18n-witmed.js`입니다. build.js가 넷을 패드 페이지 하나에 넣고, 서버는 앞의 세 파일을 `/shared/`로도 내보냅니다. 창은 **인라인 창**뿐이고 모서리 규칙은 지웠습니다(4a). 텍스트 segObj는 witmed의 문서로 열고 저장합니다(segObj 절). 그 밖의 witmed 파일과 스니펫은 패드의 것입니다(아래 "파일과 경로"). 문법 규칙 파일은 ⚙ settings → `witmed syntax rules ▸`에서 넣고 지우며 witmed 데이터의 `rules`에 보관합니다(`SBSyntax.load`, 열 때 `onSave`). 아래 설명 가운데 "지운 창"이라고 적은 것은 wspc-web 시절 기록입니다.
> - 파일, 스니펫, 설정은 호스트가 넘깁니다. 모델은 그것이 어디에 저장되는지 모릅니다.
> - `SBSyntax.load(user)`는 사용자 규칙 배열을 받고, `SBSyntax.onSave`에 저장 함수를 걸면 `add`/`remove`가 그것을 부릅니다. 테마는 14가지입니다(ccws 테마 삭제).


사용자 스펙 원문:

```
- witmed (windowed-input text mode editor)
  - 창 모드 편집 지원을 중심으로 강력한 기능을 가진, 업그레이드된 라인 에디터.
    - 완전한 텍스트 모드 인터페이스를 제공함.
    - 문법 강조 기능 제공. xml 파일로 문법 규칙 정의를 작성하여 확장 가능.
      - C-like(C, C++, C#, Obj-C), JVM(Java, Kotlin), System(Rust, Zig), Service(JavaScript, TypeScript, Perl, Go), Script(sh, bash, zsh, python), Markup(xml, html, md) 계열 언어 지원
    - vi 방식 기반의 시각 프리뷰와 내비게이션 기능을 제공함. (hjkl0- : 각각 좌, 하, 상, 우, 첫 글자, 끝 글자)
    - 독자적인 방식의 모달 편집 기능을 제공함.
      - 탐색 모드 (navigation mode): hjkl 및 방향키 탐색 제공. 창 모드, 삭제 모드 키바인딩을 입력받음. 활성화된 다른 모드가 없을 때 기본적으로 활성화되어 있는 모드. e 키바인딩으로 line wrapping을 토글할 수 있으며, r 키바인딩으로 횟수를 입력받아 마지막 내비게이션 동작을 반복할 수 있음. u를 통해 undo, U(shift-u)를 통해 redo 기능을 호출할 수 있음. shift-o 키바인딩을 통해 파일을 열고(파일 경로를 입력받음), shift-n 키바인딩으로 파일을 새로 만들 수 있으며(스크래치 버퍼로 시작), shift-q 키바인딩을 통해 에디터를 종료할 수 있음.
      - 삭제 모드 (delete mode): 탐색 모드에서 d 키바인딩으로 진입. x 또는 d 키바인딩으로 지우려는 줄을 마킹하고, enter를 통해 지정된 줄을 삭제함. hjkl0- 내비게이션을 사용함.
      - 복제 모드 (duplicate mode): 탐색 모드에서 m 키바인딩으로 진입. r 키바인딩으로 커서 마커를 배치 및 제거(토글)하고, s 키바인딩으로 src 마커, d 키바인딩으로 dst 마커를 배치하여 범위를 지정할 수 있음. (src-dst 마커는 한 쌍만 배치할 수 있으며, 항상 줄의 맨 앞에 배치됨. 영역이 지정되면 범위 내 모든 라인의 맨 앞에 마커가 배치됨. 범위가 변경될 경우 바뀐 범위에 따라 마커가 재배치됨.) w 키바인딩을 통해 창 모드로 진입할 수 있으며, 변경사항이 배치된 모든 마커에 적용됨. 커서는 마커의 위치를 지정하는 것 이외의 기능을 하지 않음. 이 경로로 진입한 창 모드에서 r/b 키바인딩을 입력할 경우, 내용은 보존되지 않고 범위 내의 글자만 삭제됨. 삭제 모드로는 진입할 수 없으며, hjkl0- 내비게이션을 사용함. 창 모드에서 복귀 트리거가 발생하면 탐색 모드 대신 복제 모드로 돌아오며, q 키바인딩을 통해 탐색 모드로 돌아갈 수 있음. 마커가 없으면 창 모드로 진입할 수 없음.
      - 창 모드 (windowed mode): 창 모드 진입 시점의 커서 위치를 기준(좌상단 기준점)으로 하여, 직사각형 또는 정사각형 영역에 창이 생성됨. 탐색 모드에서 w 키를 이용해 진입할 수 있음.
        - 커서가 화면 모서리에 가까워 공간이 부족할 때는 사각형의 네 모서리 중 다른 지점을 커서 위치에 맞춘 상태로 창이 생성될 수 있음.
        - 창은 배경색과 잘 대비되어야 함.
        - 창 내에서 기능을 수행하는 데 추가적으로 필요한 입력이 있는 경우, 창의 맨 윗 줄에 별도의 입력창을 띄워 입력을 받음. 원래 그 자리에 있던 내용은 잠시 가려지며, 입력이 완료되면 입력창이 사라지며 다시 드러남.
        - 창이 활성화된 동안에는 자유롭게 입력이 가능하며, 빈 줄에 이스케이프 코드를 입력하고 줄바꿈 입력을 전달하면 해당 줄이 삭제되며 대기 상태로 방출됨.
          - 창이 활성화된 동안에는 Ctrl+[pnfbae] 방식의 내비게이션 키바인딩이 지원됨. (Emacs/Bash식 내비게이션: +p (이전 행), +n (다음 행), +f (다음 열), +b (이전 열))
          - 창이 활성화된 동안 키워드 히스토리 버퍼 기반 자동완성(현재 세션에서 입력한 적 있는 단어 + 현재 커서 위치로부터 앞뒤로 1kB 범위에 있는 단어의 목록을 기반으로 자동완성 제안)이 제공됨. 처음에는 아무런 항목도 선택되어 있지 않으며, tab으로 이전 항목, enter로 다음 항목을 선택하고 backspace로 입력함. tab 또는 enter로 항목을 선택하기 이전의 backspace 입력은 원래대로 앞 글자 지우기로 동작함. shift-enter 또는 mod(ctrl/alt/super)-enter 입력으로 자동완성을 무시하고 줄바꿈을 입력할 수 있음.
        - 대기 상태에서는 창이 계속 표시되나 새로운 내용이 입력되지 않으며, 원샷 키바인딩(싱글 스트로크 키바인딩)을 통해 다음과 같은 작업을 수행할 수 있음.
          - (i) 현재 창 내용을 현재 커서 위치에 삽입
          - (a) 현재 창 내용을 현재 줄 끝에 추가
          - (f) 키워드 연쇄 검색: 창 내용의 첫 단어를 커서 뒤에서 찾아 표시함. 반복하여 누를 경우, 방금 찾은 단어의 바로 다음 단어까지 일치한다면 해당 단어를 표시, 아니라면 방금 찾은 단어 뒤에서 창의 첫 단어를 찾아 표시함. 커서는 찾은 단어의 위치로 이동함. 이 기능을 호출하면 창이 일시적으로 숨겨지며, esc 또는 shift-f를 누르면 현재 커서 위치를 기준으로 창이 다시 표시됨. 창이 숨겨져 있을 때는 hjkl0- 키바인딩 셋을 이용한 내비게이션이 활성화됨. 끝까지 검색한 경우 처음으로 돌아가지 않음.
          - (r) 현재 줄을 창 내용 뒤로 덧붙이기. 원래 있던 줄은 빈 줄로 교체됨.
          - (b) 현재 줄에서 커서 뒤의 K개 글자를 창 내용 뒤에 덧붙이기. 원래 있던 글자는 삭제됨. K는 키바인딩 입력 직후 별도로 입력받음.
          - (d) 현재 창을 폐기. 창에 입력되어 있던 내용은 사라짐.
          - (s) 현재 창을 스니펫으로 저장. 스니펫의 이름을 입력받은 뒤 저장됨.
          - (l) 현재 창을 스니펫으로 대체. 원래 창 내용은 사라짐.
          - (p) 현재 창 내용의 끝에 스니펫을 덧붙임.
          - (e) 창을 다시 활성화시키고 편집 모드로 돌아가기.
          - (c) 창 설정: 창 크기와 이스케이프 패턴을 재설정함.
          - (shift-d) 스니펫 메뉴. 스니펫을 확인하거나 삭제할 수 있음. (이외의 기능은 다른 키바인딩에서 제공되므로 제외)
          - (shift-s) 저장. 현재 상태를 파일에 커밋하거나 새 파일로 저장함. (경로를 제외한) 파일 이름을 입력받으며, 이미 있는 파일을 열었을 경우 이름이 미리 입력되어 있음. 편집기로 열었던 파일 이름과 입력값이 같다면 저장하며, 아니라면 (이름을 제외한) 경로를 받아 새 파일로 저장함.
    - 내용의 삭제는 창 모드에서 줄 내용을 가져온 뒤, 창을 버리는 방법으로 수행함. 빈 줄에서 창을 버릴 경우, 해당 줄 자체가 삭제됨.
    - 창 모드 대기 상태에서 i, a, 또는 d 키바인딩이 입력된 경우, 기능을 수행하고 탐색 모드로 돌아감.
   - 현재 상태에서 사용할 수 있는 키바인딩이 표시되는, 스크롤 가능한 키바인딩 버튼 바를 창 상단 영역에서 제공함. 버튼 바는 항상 표시됨.
      - 탐색 모드: w, e, r, d, m, u, shift-u, hjkl0- 키바인딩 세트
      - 창 모드 (대기): i, a, f, r, b, d, s, p, e, c, l, q, n, o, shift(toggle, 1회 입력 후 비활성 상태로 복귀)
      - 창 모드 (연쇄 검색): f, shift-f, hjkl0- 키바인딩 세트
      - 창 모드 (입력/활성화/입력 창): 키 코드 모드(직접 입력)/텍스트 필드 모드(GUI 또는 웹 환경인 경우에만 지원됨) 전환 버튼, tab, enter, mod-enter, backspace, esc, 방향 키, ctrl-a, ctrl-e
      - 삭제 모드: x, d, q, enter, hjkl0-
      - 복제 모드: r, s, d, w, q, hjkl0-
      - 버튼 바 양쪽 끝에 페이지 스크롤 버튼과 위치 변경 버튼이 표시됨. 누를 경우, 버튼 바 위치가 상/하/우/좌 순서의 순환 리스트에서 다음 항목으로 바뀜.
  - undo/redo 기능은 분기 없는 diff stack으로 구현됨.
  - 단어는 공백 문자(ascii: space, tab, line endings)를 기준으로 분리함.
    (개정, 원문 그대로) - 단어는 의미 있는 단어를 구성하는 문자의 연속(ascii A-z, etc.)을 기준으로 분리함.

  - (GUI 렌더링 환경 한정) 정확한 폰트 및 커서 렌더링을 위해, 보이지 않는 320자 문자열을 UI 영역에 배치하고 이를 척도로 이용하여 커서 한 칸의 지오메트리를 계산함. 창 크기가 변하는 경우 이 값을 다시 계산하며, 렌더링 시점에서 마지막 계산 이후 400ms가 지난 경우에도 이 값을 다시 계산함. 
```

구현:

- **이번 재구현(스펙 개정)에서 바뀐 것**: 탐색 모드의 입력 모드 `i`와 줄 잘라내기 `x`를 없앰(스펙에서 입력 모드가 빠지고 `w`가 곧바로 입력 상태의 창을 엶). `r`은 마지막 이동만 반복. `U` 다시 하기(분기 없는 diff 스택), `Shift+O`·`Shift+N`·`Shift+Q`. 단어는 공백(스페이스·탭·줄끝)으로 나눔. 자동완성의 문서 단어는 커서 앞뒤 1kB. `Mod+Enter`. 연쇄 검색을 끝내면 지금 커서 자리에 창. 대기 `r`·`b`는 창 내용 뒤에 덧붙임. 저장은 같은 이름이면 바로 저장(커밋 메시지를 묻지 않음), 다르면 경로를 물음. 복제 모드의 창은 마커가 있을 때만. 버튼 바는 항상 표시(플랩 메뉴 없앰), 양 끝에 페이지 스크롤 버튼. 문법 규칙 파일을 XML로도 씀, Obj-C·Zig·Perl·Kotlin 스크립트 규칙 추가.
- **구성**: 모델 `shared/witmed.js`의 `SBWitmed.Model`(node에서 `test/witmed.test.js`가 vm으로 실행)과 순수 함수(`inlineLeft`, `parseSettings`, `fmtSettings`, `cells`, `indexAtCell`, `nextToken`, `typeForExt`, `wordList`, `suggestions`, `around`, `textDiff`, 경로 `normPath`·`folderPathOf`·`entryPathOf`·`folderByPath`·`entryByPath`). 화면 `client/witmed.js`(`SBWitmedUI.open({el, load, save, padTheme, help, onClose})`, 모델의 호스트를 겸함). 패드 쪽 연결은 `client/app.js`의 `openWitmed()`(루트 메뉴 `⌨ witmed`, `self.sboard.openWitmed`). 스타일은 `client/index.src.html`의 `.witmed`. 편집기 안의 키는 편집기에서 멈춰 패드 단축키(Ctrl+Z, Esc, 화면 키보드)에 가지 않고, F1과 `?`는 패드 안내서의 witmed 절을 엶.
- **파일과 경로**: segObj 문서가 아닌 "파일"은 패드의 텍스트 파일입니다. 패드 설정과 함께 인스턴스별로 `STORE` 항목 `witmed`(localStorage `sboard.witmed[@인스턴스]`, file-oriented면 .sbml 파일)에 `{prefs, files: {경로: {text, v, at}}, snippets: [{name, text}], rules: [규칙 파일]}`로 보관합니다. "경로"는 루트 폴더 `/`, 폴더 `/a/b`, 파일 `/a/b/이름.확장자`(`normPath`가 빈 칸·겹친 `/`를 정리). 폴더는 따로 없고 파일 경로에서 나옴. "파일에 저장"은 그 파일의 내용을 바꾸고 버전(`v`)을 하나 올림. 다음에 열면 마지막 파일(`prefs.last`)이 열림. 지운 창에서는 wspc-web의 텍스트 엔트리였습니다.
- **텍스트 모드 화면**: 글자 칸 격자(`--cw` = 고정폭 글꼴의 한 칸 너비, `--lh` = 줄 높이). 한 칸의 지오메트리(`--cw`·`--lh`)는 화면(`.wm-screen`) 안에 잠깐 놓는 보이지 않는 `M` 320개(`PROBE_N`, `inline-block`이라 높이가 줄 높이)의 너비÷320과 높이로 잽니다(`measureCell()`). canvas `measureText`는 `ui-monospace` 같은 글꼴 목록을 화면과 다른 글꼴로 풀거나 글자 폭 반올림이 달라, 줄 뒤로 갈수록 커서가 글자와 어긋났기 때문입니다. 창이 커지는 애니메이션의 CSS 배율은 되돌려 잽니다(화면의 `offsetWidth`와 실제 너비가 2px 넘게 다를 때만; `offsetWidth`는 정수라 늘 나누면 0.03% 정도 오차가 생김). 다시 재는 때: witmed 창 크기가 바뀔 때(`ResizeObserver` → `remeasure`)와, 그릴 때 마지막 측정에서 400ms(`REMEASURE_MS`)가 지났을 때. 그 사이의 그리기는 잰 값을 그대로 씀(행·열 수는 매번 화면 크기로 다시 셈). 행 = 문서 행들 + 상태 줄 하나, 왼쪽은 줄 번호 칸(`view.gutter`). 칸 너비는 `cells()`: 동아시아 전각·이모지 2칸, 탭 4칸, 그 밖 1칸. ASCII가 아닌 글자는 칸 너비의 inline-block에 그려 격자를 지킵니다. 보이는 행·열만 그리고, 커서가 보이도록 위아래(`top`)·좌우(`left`, 칸 단위)로 스크롤합니다. 문서 밖 행은 `~`.
- **강조·테마**: `W.Syntax.forExt(ext)`의 규칙, `W.Syntax.highlight`의 결과(평평한 span)를 칸 단위로 다시 잘라 그림. 줄별 여러 줄 상태는 텍스트가 바뀔 때(`model.rev`) 다시 계산. 내장 규칙(`syntax.js`의 `BUILTIN`)이 스펙의 계열을 모두 덮음: C-like(c h cpp hpp cc cxx hh cs m mm — Obj-C의 `@interface` 같은 지시어는 `meta`), JVM(java kt kts), System(rs, 새 `Zig` 규칙 zig zon), Service(js ts 등, go, 새 `Perl` 규칙 pl pm t), Script(sh bash zsh, py), Markup(xml html htm svg, md). **XML 규칙 파일**: `<syntax name extensions ignoreCase>` 안에 `<rule token pattern [flags]/>`(pattern은 요소 텍스트·CDATA로도), `<multiline token begin end/>`, `<keywords token>공백으로 나눈 단어</keywords>`, `<extension>`. `W.Syntax.fromXml`(node에서도 도는 작은 XML 읽개: 선언·주석·CDATA·엔티티, 줄 번호가 든 오류), `toXml`, `parseRuleFile`(`<`로 시작하면 XML, 아니면 JSON). 규칙 파일 창(`W.apps.syntax`, wspc 편집기 문법 메뉴)이 XML·JSON 붙여넣기·파일(.xml/.json)·엔트리를 받고 내장 규칙을 "XML 열기"로 보여 줌; 등록한 규칙은 witmed에도 그대로 쓰임. 테마는 `W.Syntax.themeVars(theme, dark)`(sboard 색 테마 `sb:<preset>` 또는 편집기 스킴). 인스턴스 데이터 `witmed` = `{theme, dark, w, h, esc}`(기본 `sb:sboard`, 다크, `40x8 .`).
- **모드** (`model.mode` `nav` | `del` | `dup` | `window`, `model.win.state` `active` | `standby`): 탐색 모드 키 `hjkl`·방향키·`0`·`-`(Home·End·PageUp·PageDown도), `w` 창 모드, `d` 삭제 모드, `m` 복제 모드, `e` 줄 바꿈, `r` 이동 반복, `u` 되돌리기, `U`(Shift+U) 다시 하기, `Shift+O` 열기, `Shift+N` 새 파일, `Shift+Q` 종료, `t`·`T` 테마·다크, `?` 도움말. Ctrl·Alt 조합은 브라우저에 맡김. 세로 이동은 칸 열을 기억(`wantX`).
  - **줄 바꿈 `e`**: 화면에서만 접습니다(문서·커서·`hjkl`은 논리 줄 그대로). 한 줄은 텍스트 칸 너비(`textCols()`)에 들어가지 않는 글자 앞에서 다음 화면 행으로(`wrapStarts(l)`; 전각은 2칸이라 칸 경계에서 쪼개지지 않음). 켜면 가로 스크롤 없이, 이어지는 행의 줄 번호 칸에 `↪`. `visualRows()`가 화면 행 목록, `cursorScreen()`·`scroll()`·마우스(`posAt`)가 이를 따름. 상태 줄에 `↩ 줄 바꿈`. 인스턴스 데이터 `witmed.wrap`에 기억(기본 끔).
  - **반복 `r`**: 횟수를 상태 줄에서 묻고(기본 1, 최대 10000; Esc 취소) 마지막 내비게이션 동작(`model.last` = 탐색 모드에서 마지막으로 누른 이동 키: `hjkl`, 방향키, `0`, `-`, Home, End, PageUp/Down)을 그만큼 다시 합니다. 편집·되돌리기는 반복하지 않고, 그 사이에 편집이 있어도 마지막 이동을 반복합니다.
  - **되돌리기 `u` / 다시 하기 `U`**: 분기 없는 diff 스택(`undoStack`·`redoStack`, 최대 1000). 편집 앞에서 `pushUndo()`가 텍스트를 적어 두고, 편집 끝의 `changed()`가 그것을 diff 하나 `{o, del, ins, c0, c1}`(바뀐 구간 하나 — `textDiff`, 공통 앞·뒤를 뺀 나머지; 커서는 편집 전·후)로 바꿔 쌓습니다(바뀐 것이 없으면 쌓지 않음). `u`는 diff를 거꾸로 적용하고 커서를 편집 전 자리로, `U`는 다시 적용하고 편집 후 자리로. 새 편집은 다시 하기 쪽을 비움(분기 없음). 한 번의 대기 `i`·`a`, 삭제 모드의 Enter, 복제 모드 창의 `i`·`a`·`r`·`b`가 각각 한 단계. 파일을 열거나 새로 만들면 두 스택을 비움.
  - **삭제 모드 `d`** (`model.mode` `del`, 표시한 줄 `model.del`: 줄 번호 Set): `x`·`d`는 현재 줄의 표시를 켜고 끔(토글), `Enter`는 표시한 줄을 한꺼번에 지우고(되돌리기 한 번, 다 지우면 빈 줄 하나) 탐색 모드로, 커서는 처음 지운 줄 자리의 첫 글자. 표시가 없을 때 Enter는 상태 줄에 안내만. `hjkl`·`0`·`-`·방향키 이동. `q`(버튼 바에 있는 키)와 덧붙인 `Esc`는 지우지 않고 탐색 모드로. 표시한 줄은 취소선과 붉은 바탕(`.wm-row.wm-del`), 상태 줄에 "표시 N줄".
  - **복제 모드 `m`** (`model.mode` `dup`, `model.dup` = `{marks, src, dst}`): `r`은 커서 자리에 커서 마커를 놓고, 같은 자리에서 다시 누르면 걷음(여러 개). `s`·`d`는 현재 줄의 맨 앞에 src·dst 마커(한 쌍뿐이라 다시 누르면 옮겨 감). **범위는 src 줄부터 dst 줄까지(두 줄 포함, 순서 무관)** 로 정했습니다 — 줄 맨 앞 두 점 사이로 하면 마지막 줄을 범위에 넣을 수 없어서입니다. src와 dst가 둘 다 있으면 범위 안 모든 줄의 맨 앞에 마커가 놓입니다(`rangeMarks()`). 이 마커는 저장해 두지 않고 그때그때 src·dst로 만들므로, `s`·`d`로 범위를 바꾸면 곧바로 바뀐 범위에 맞춰 다시 놓이고, 편집 뒤에도 늘 줄 맨 앞에 있습니다(넣은 내용 뒤로 옮겨 가는 커서 마커와 다름). `w`는 탐색 모드의 `w`처럼 창을 바로 입력 상태로 열되, **마커(커서 마커 또는 범위)가 하나도 없으면 열지 않고** 상태 줄에 알립니다(src만 있고 dst가 없으면 범위가 아님). 그 창을 닫으면(`i`·`a`·`d`) 복제 모드로 돌아옵니다. 커서는 마커 자리를 정할 뿐 편집 대상이 아닙니다. `q`는 마커를 모두 걷고 탐색 모드로. 이동은 `hjkl0-`, `d`가 dst라 삭제 모드로는 못 들어감.
    - 창에서 변경이 모든 마커(커서 마커 + 범위의 줄 맨 앞 마커, 같은 자리는 한 번)에 적용: `i`는 창 내용을 각 마커 자리에, `a`는 각 마커 줄의 끝에(같은 줄이면 한 번). 마커는 넣은 내용 뒤로 옮겨 가서 이어 넣을 수 있음. `r`(줄)·`b`(커서 뒤 K글자)는 각 마커에서 지우되 **창에 담지 않고**(창 내용 그대로), src-dst 범위가 있으면 범위 안의 글자만 지움(범위 밖 커서 마커에서는 아무것도 지우지 않음); 범위가 아직 없으면 자르지 않고 지움. 겹치는 구간은 합쳐 한 번만. 한 번의 `i`·`a`·`r`·`b`가 되돌리기 한 번(`applyEdits`). 마커·src·dst·커서는 편집을 따라 옮겨 감(지운 구간 안이면 그 시작으로). `d`는 창만 버림(빈 줄 삭제 없음). 스니펫·검색·저장 키는 평소와 같음.
    - 화면: 커서 마커는 글자 칸 테두리(`.wm-mk`), 범위의 줄 맨 앞 마커는 점선 테두리(`.wm-mk.rng`), src·dst는 줄 번호 칸 마지막 칸에 `s`·`d`(같은 줄이면 `⇕`, `.wm-sd`), 범위 줄은 엷은 강조(`.wm-row.wm-rng`). 상태 줄 모드는 "복제"(창이면 "복제 · 창 · …")와 "마커 N(커서 마커 + 범위의 마커) · src n · dst n".
- **창 (인라인, 4a)**: `w`를 누르면 커서 줄(`win.at`) 바로 아래에 창이 들어갑니다. 처음 두 행(입력 행 하나 + 창의 상태 표시줄)이고, 그 아래 줄은 밑으로 밀려 보입니다(`visualRows()`가 문서 행 사이에 `{l, win: i}`·`{l, win: 'status'}` 행을 넣음; `blockRows(l)` = 그 줄의 행 + 창의 행). 창의 글 행은 지금까지 가장 많았던 줄 수(`win.grow`)만큼이라 줄을 바꿀 때마다 한 행씩 늘고 줄지 않으며, 설정의 세로 `h`까지 늘어난 뒤에는 창 안에서 스크롤(`textRows()`, `winRows()` = 글 행 + 상태 표시줄). 스니펫 메뉴는 `h` 행을 모두 씀. 마지막 행은 늘 상태 표시줄로 입력/대기, 줄 수, 글자 수(줄바꿈 뺌), 창 커서의 행:열(`winStatus()`)을 보입니다. 왼쪽은 커서가 있던 화면 칸(`win.col`)이고, 오른쪽 끝을 넘으면 들어갈 만큼 왼쪽으로(`inlineLeft`, 줄 번호 칸 안으로는 가지 않음), 너비는 설정의 가로 `w`. 입력 중이거나 프롬프트·메뉴가 있으면 창 전체가 화면에 들도록 스크롤하고(`focus()`), 대기 중에는 문서 커서를 따라 스크롤(창은 제 줄 아래에 남음). 연쇄 검색 뒤 `Esc`·`Shift+F`는 그때의 커서 줄 아래에 다시 둡니다(`anchorWindow()`). 창 행은 테마의 전경·배경을 뒤바꾼 색, 대기 중에는 엷게, 상태 표시줄은 아래에 강조 줄. 지운 창은 커서 칸을 한 모서리에 맞춘 떠 있는 사각형이었습니다(`place`, 지움).
  - **설정**: `"<가로>x<세로> <패턴>"`(`x`·`X`·`×`·`*`; 패턴을 빼면 그대로; 가로 4–240, 세로 1–120). 가로는 창 너비, 세로는 창이 늘어날 수 있는 글 행 수입니다. **창 크기와 이스케이프 패턴은 대기 상태의 `c`로만 바꿉니다** — 상태 표시줄에서 지금 설정을 채운 채 묻고(Enter 적용, Esc 그대로) 창을 다시 맞춥니다. `w`(탐색 모드·복제 모드)는 묻지 않고 지금 설정으로 창을 엽니다. 바뀐 설정은 다음 창에도 쓰임(`prefs`).
  - **입력 상태**: 글자·IME 입력은 숨은 textarea의 `input`/`compositionend`로 받음(`model.type`). Enter: 커서 줄이 이스케이프 패턴과 정확히 같으면 그 줄을 지우고 대기 상태로, 아니면 줄 나눔(`activeEnter`). Ctrl+P/N/F/B/A/E, 방향키, Home/End, Backspace/Delete, Tab(공백 2). Esc는 대기로 가는 법을 상태 줄에 알릴 뿐입니다.
  - **단어**(개정): 단어를 이루는 문자가 이어진 덩어리입니다.
    - 단어 문자는 유니코드 글자 `\p{L}`(영문 A–Z·a–z, 한글, 가나·한자, 키릴·그리스 등 모든 문자), 결합 부호 `\p{M}`, 숫자 `\p{N}`, `_`입니다. 공백·문장 부호·기호에서 나뉩니다.
    - 정의는 `WCH`/`WORDS`/`WORD_END`와 `isWordAt(text, i)`에 있습니다. `isWordAt`는 서로게이트 쌍의 두 반쪽 모두 같은 문자로 봅니다.
    - 이 정의를 쓰는 곳: 자동완성의 접두어와 후보, 문서 단어와 1kB 경계(`around`), 히스토리에 넣는 단어(입력한 단어 뒤에 단어가 아닌 문자가 오면 끝난 단어), 연쇄 검색의 창 단어·다음 단어(`nextToken`)·찾기(`findWord`: 단어 전체로만 맞춤, `cat`은 `concat`·`cat_x` 안에서 맞지 않음).
    - 그 전에는 단어를 공백으로 나눴습니다. 그래서 `f(x),` 같은 토큰이 그대로 한 단어였고, 연쇄 검색은 부분 문자열로 찾았습니다.
  - **자동완성**(입력 상태): 단어 = 위의 단어(개정 전: 공백 문자로 나눈 토큰). 창 커서 바로 앞의 단어가 접두어이고, 그보다 긴 후보를 최대 8개 — 키워드 히스토리(최근 것 먼저) 다음 문서 커서 앞뒤 1kB(UTF-8 바이트, `around`; 경계에서 잘린 단어는 뺌) 안의 단어(두 글자 이상, 빈도순; 텍스트나 커서가 바뀌면 다시 셈). 히스토리는 이 페이지의 witmed 창들이 함께 쓰는 세션 버퍼(최대 500, `Model`의 `history` 옵션으로 바꿀 수 있음)로, 창에 입력해 끝낸 단어(뒤에 공백·줄바꿈이 온 것), 대기 상태로 나갈 때 창의 모든 단어, 고른 후보가 들어갑니다. 목록이 있을 때: 처음에는 고른 것이 없고, `Tab` 이전 항목·`Enter` 다음 항목(둘 다 돌아감, Enter는 줄을 나누지 않음), 고른 뒤 `Backspace`는 접두어 뒤 나머지를 입력(그 뒤 다음 입력까지 목록 숨김), 고르기 전 `Backspace`는 앞 글자 지우기. 그 밖의 키를 누르면 고른 것이 풀립니다. `Shift+Enter`와 `Mod+Enter`(Ctrl·Alt·Super(⌘) + Enter)는 목록과 고른 것을 무시하고 Enter와 똑같이 처리(줄바꿈; 목록이 없을 때는 Enter와 같아 이스케이프 패턴 줄이면 대기로). 덧붙인 것: `Esc`는 목록을 숨기고, 커서 줄이 이스케이프 패턴과 같으면 Enter는 목록보다 대기 전환이 먼저입니다. 목록은 단어 아래(자리가 없으면 위)에 테마 본래 색으로, 고른 항목은 커서 색으로 그려집니다(`.wm-ac`).
  - **대기 상태**: 스펙의 원샷 키 `i a f r b d s l p e c D S`와 `Shift+O`·`Shift+N`·`Shift+Q`(탐색 모드와 같음; 버튼 바의 `q n o`는 Shift 토글과 함께 눌러 씀, Shift 없이 누르면 안내만). 방향키·`0`·`-`·Home·End로 문서 커서를 옮길 수 있음(`h`·`j`·`k`는 쓰지 않음: `l`이 대기 키). `i`·`a`·`d` 뒤에는 창이 닫히고 탐색 모드. `i`·`a` 뒤 커서는 넣은 내용 끝. `r`은 현재 줄을 창 내용 뒤로 덧붙임(창이 비었으면 그 줄이 내용, 아니면 새 줄로). `b`의 K는 코드 포인트 단위, 창 내용 끝(마지막 줄 끝)에 붙임. `d`는 커서 줄이 비어 있고 문서에 줄이 둘 이상이면 그 줄을 지움.
  - **연쇄 검색 `f`**: 창의 단어 = 위의 단어. 처음(또는 다른 키 뒤)에는 커서 위치부터 첫 단어를 단어 전체로 찾고(`findWord`), 연달아 누르면 방금 찾은 단어 다음 단어가 창의 다음 단어와 정확히 같을 때 그것, 아니면 방금 찾은 곳 끝부터 첫 단어. 찾은 곳은 강조(`mark`)하고 커서를 그 처음으로. 더 없으면 상태 줄에 알리고 마지막으로 찾은 곳을 그대로 보임(끝에서 처음으로 돌아가지 않음). `f`를 누르면 창이 숨겨지고(`win.hidden`, 상태 줄 모드 "창 · 검색") 그동안은 `f`(계속 검색)와 `hjkl`·`0`·`-`·방향키(문서 커서; 창이 보이는 대기 상태와 달리 `h` `j` `k` `l`도 이동)만 듣고 다른 대기 키는 상태 줄 안내만 합니다. `Esc`나 `Shift+F`로 창이 **지금 커서 자리를 기준점으로** 그때의 커서 줄 아래에 다시 보이고(`anchorWindow()`, 대기 상태 그대로) 연쇄는 끝납니다.
- **창의 상태 표시줄 입력**(`model.ask(label, value, {complete})` → Promise<string | null>): 창이 있으면 창의 상태 표시줄을 입력창으로 바꿔 묻고(행이 늘지 않음), 끝나면 상태 표시줄로 돌아옴. 창이 없을 때 — 탐색 모드의 `r` 횟수, `Shift+O`·`N`·`Q` — 는 편집기의 상태 줄. Enter(`Mod+Enter`도) 확인, Esc 취소, ←→ Home End Backspace Delete, Tab은 `complete` 후보(스니펫 이름, 파일·폴더 경로)를 차례로. 값이 잘리지 않도록 라벨을 줄여 보임. 지운 창은 창의 맨 윗줄을 썼습니다.
- **스니펫**: 패드의 텍스트 스니펫(`witmed.snippets`, 그림 스니펫과 따로). `s`는 같은 이름이면 바꿈, `l`·`p`·`Shift+D`는 그 목록. `Shift+D` 메뉴는 창 안의 목록(↑↓·`j` `k`, Enter·`v` 보기, `x`·Delete 지우기 → 상태 표시줄에서 `y` 확인, Esc·`q` 닫기). 지운 창은 워크스페이스 스니펫 API를 썼습니다.
- **저장 `Shift+S`**(대기 상태): 파일 이름 입력(열린 파일이면 `이름.확장자`가 채워져 있음). 입력이 그 이름(확장자 있든 없든)과 같으면 바로 저장: 바뀐 것이 없으면 알리고, 있으면 그 파일의 내용을 바꾸고 버전을 올림. 다르면(새 문서 포함): `이름.확장자`로 나누고(확장자 없으면 지금 것) 상태 표시줄에서 경로(폴더, 이름 없이)를 물음 — 열린 파일의 폴더가 채워져 있고 Tab은 있는 폴더 경로를 완성. 그 경로에 새 파일을 만들고 이후 witmed는 새 파일에 묶임. 이미 있는 경로면 받지 않음("이미 있는 파일입니다", 그 파일은 `Shift+O`로 열어 저장).
- **열기**: 메뉴 → ⌨ witmed. 마지막에 연 파일이 있으면 그것, 없으면 빈 새 문서. 편집기 안에서는 `Shift+O`가 파일 경로를 묻고(Tab은 파일 경로 완성) 그 파일을 엶; `Shift+N`은 빈 스크래치 버퍼(이름 없음, 저장하면 이름·경로를 물음); `Shift+Q`(또는 버튼 바 끝의 `✕`)는 편집기를 닫음. 셋 다 저장하지 않은 변경이 있으면 `y`로 확인(열기는 경로를 받은 뒤).
- **키바인딩 버튼 바**: 항상 표시(접기 없음). witmed 창 맨 위(`.wm-bar`)에 한 줄: 양 끝(`.wm-end`)에 위치 변경 버튼과 페이지 스크롤 버튼, 그 사이 키 버튼(`.wm-keys`)만 가로 스크롤. 버튼 목록은 `model.barKeys(shift)`(상태별, node 테스트), 누르면 그 키를 `model.key`로 보내므로 키보드와 똑같이 동작.
  - 상태별: 탐색 `w e r d m u Shift+U h j k l 0 -` / 삭제 `x d q ⏎ h j k l 0 -` / 복제 `r s d w q h j k l 0 -` / 창·입력과 입력창(프롬프트, 탐색 모드의 `r` 횟수 포함) `키 코드 모드 ⇄ 텍스트 필드 모드` `Tab` `⏎` `Mod+⏎`(Ctrl+Enter로 보냄) `⌫` `Esc` `← ↑ ↓ →` `Ctrl+A` `Ctrl+E` — 키와 똑같이 동작(입력창의 `Ctrl+A`·`Ctrl+E`는 처음·끝, ↑↓는 하는 일 없음) / 창·대기 `i a f r b d s p e c l q n o Shift` / 창·검색(숨김) `f Shift+F h j k l 0 -`. 스펙 목록에 없는 스니펫 메뉴는 끝낼 수 있게만 `↑ ↓ ⏎ x Esc`. 텍스트 필드 모드의 창 입력에서 입력 줄에 글이 있으면 `⌫ ← → Ctrl+A Ctrl+E`는 그 입력 줄을 편집하고, 나머지 키(와 빈 입력 줄에서의 모든 키)는 입력 줄을 먼저 창에 넣은 뒤 창으로 보냄.
  - **Shift(토글, 한 번 입력 후 꺼짐)**: 한 번 누르면 켜지고(버튼 강조, 대기 키가 대문자로 보임) 다음 버튼 하나에 Shift를 붙인 뒤 저절로 꺼짐. 대기 상태에서 쓰는 대문자 키는 `Shift+D`(스니펫 메뉴)·`Shift+S`(저장)·`Shift+Q`·`Shift+N`·`Shift+O`. 대기 상태를 벗어나면 꺼짐.
  - **페이지 스크롤**: 앞 끝의 `«`(세로 바면 `⇞`)·뒤 끝의 `»`(`⇟`)가 키 버튼 줄을 보이는 너비(세로 바면 높이)만큼 앞뒤로 부드럽게 스크롤.
  - **위치 변경**: 바의 처음과 끝에 위치 변경 버튼(다음 위치의 화살표 `▲ ▼ ▶ ◀`; 키 버튼만 스크롤하므로 늘 양 끝에 있음). 누르면 위 → 아래 → 오른쪽 → 왼쪽 → 위(`BAR_POS`, `nextBarPos`). 인스턴스 데이터 `witmed.barPos`(기본 `top`). 문서 화면·텍스트 필드는 바가 있는 쪽을 비켜 섬(CSS 변수 `--top` `--bot` `--left` `--right` `--ftop`). 오른쪽·왼쪽이면 세로 바(너비 64px, 세로 스크롤)이고, 입력 방식 전환 버튼은 아이콘만(`⌨ ⇄` / `✎ ⇄`, 이름은 툴팁).
  - **키 코드 모드 / 텍스트 필드 모드**(`witmed.field`, 기본: 터치 화면이면 텍스트 필드): 키 코드 모드는 지금까지처럼 커서 자리의 숨은 필드로 키와 글자를 바로 받습니다. 텍스트 필드 모드는 같은 필드를 바 아래에 보이는 입력 줄로 바꿔(요소를 옮기지 않아 키보드가 닫히지 않음) 터치 키보드가 보통 입력란처럼 씁니다(조합, 자동 고침, 줄 안 Backspace). 입력창도 텍스트 필드 모드면 이 필드가 그 값을 그대로 보여 주고 편집합니다(양쪽이 같게 유지; Enter·Esc·Tab·Ctrl 키와 바의 키는 입력창이 처리). 창 입력에서는 Enter(키 이벤트든 줄바꿈 글자든)면 그 줄을 창에 넣고 Enter를 보냄(`Shift+Enter`로 — 자동완성은 고르지 않고, 이스케이프 패턴 줄이면 대기로). 빈 필드에서의 Backspace·방향키·Ctrl 키는 창으로 감. 바의 전환 버튼·대기 전환 때 남은 글은 창에 넣음. 텍스트 필드 모드에서는 witmed 자동완성을 끔(`model.noAc`; 터치 키보드의 추천을 씀).
  - **터치 화면**: 키보드(텍스트 입력)가 필요할 때만 필드에 포커스 — 탐색·대기에서는 포커스를 빼서 키보드가 화면을 가리지 않게 하고, 버튼 탭으로 창 입력이나 입력창이 열리면 그 탭 안에서 포커스(iOS는 탭 안에서 준 포커스에만 키보드를 띄움); 서버를 기다리는 키(`p` 등)는 미리 포커스를 줬다가 끝난 뒤 정리. 버튼은 포커스를 가져가지 않음(누르는 동안 키보드 유지). 숨은 필드 글자 크기 16px(iOS 확대 방지). 키 코드 모드·입력창에서도 줄바꿈 글자로 온 Enter는 Enter 키로 처리.
- **키 입력 처리**: 숨은 textarea의 keydown에서 명령을 처리하고, 입력 상태·프롬프트의 글자는 `input` 이벤트로 받아 IME를 살립니다. 한글 자판처럼 다른 배열에서 누른 명령 키는 `e.code`(KeyH → `h`)로 읽고, Shift+영문자는 대문자로 맞춥니다. 프롬프트·서버·sliss 대화상자를 기다린 키가 끝나면 다시 그리고 키보드 초점을 되찾습니다.
- **추가한 것(스펙 밖)**: `t`(편집기 테마를 차례로; 처음은 패드의 색 테마를 따르고, 한 바퀴 돌면 다시 패드 테마)·`Shift+T`(다크·라이트), `?`(패드 안내서의 witmed 절), 마우스 클릭으로 커서 옮기기(탐색·대기, 창의 행은 무시), 삭제 모드의 `Esc`, 버튼 바 끝의 `✕`(닫기).

## gas2-mdl (greeter/authenticator screen service)

사용자 명세 (원문):

- sboard 솔루션 세션의 사용자 진입점과 비밀번호로 보호된 인스턴스에 대한 인증 인터페이스를 제공하는 모듈.
- 모든 인스턴스에 대해 항상 활성화되어 있으며, 인증 화면 및 시작 화면을 제공함.
- 인스턴스별 로그온 화면으로서 동작하며, 커스터마이징 가능한 greeter와 기본 인증 화면을 대체하는 비밀번호 입력 기능을 제공함.
- 기본 UI는 모던 대시보드와 유사한 뉴모피즘 스타일의 greeter이며, 화면에 현재 시각, 로그온하는 인스턴스의 이름 및 식별자, 한 줄 팁 및 유용한 기능 힌트, 소개 패널 펼치기 버튼, 테마 전환 버튼, 비밀번호 입력 폼(비밀번호가 없는 경우 시작하기 버튼)이 제공됨.
- 플랫 대시보드에서 사용되는 테마로 전환 가능함.
- 모던 대시보드 테마일 때는 다크 모드로 전환 가능.
- (12월 19일 갱신) 플랫 테마일 때는 플랫 대시보드에서 사용되는 스큐어모피즘 테마로 전환 가능함.
- (12월 19일 갱신) 모던 대시보드 테마일 때는 다크 모드 및 sboard color themes로 전환 가능.
- 간단한 소개 화면을 제공함 (sboard (spaceboard)의 이름, 정의, 다섯 가지 환경: 웹 데스크탑, 플랫 대시보드, 모던 대시보드, 게임형 작업공간, 화이트보드).
- (12월 21일 갱신) gas2-mdl에서는 접속한 시간의 타임스탬프를 기준으로 10초 단위의 timespan window가 제공되며, 한 window당 2번의 로그인 시도만 가능. 시간당 한도 초과 시 초과된 횟수만큼 다음 timespan window를 비활성화함. 한도에 도달하여 대기해야 하는 경우 사용자에게 안내함.
- (12월 21일 갱신) 루트 비밀번호를 설정하지 않으면 gas2-mdl에서 설정하도록 안내하며, 그렇지 않으면 모든 기능에 접근할 수 없음.

구현 (`gas2/server.js`, `gas2/web/greeter.html|js|css`, 카탈로그 `shared/i18n-gas2.js`):

> wspc-web을 지우면서 플랫 대시보드와 스큐어모피즘 테마(`skins.css`), 테마 전환 버튼, 소개 패널도 지웠습니다. 명세의 플랫·스큐어모피즘 테마와 다섯 가지 환경 소개는 그 환경들이 없어져서 구현하지 않습니다. 화면은 sboard 스타일 하나입니다.

- **언제 보이나**
  - 비밀번호가 있는 인스턴스(루트 포함): 로그인하지 않은 모든 페이지 요청(`/`, `/<코드>` 등)에 로그온 화면을 401로 보냅니다. 로그인은 `POST /api/login`이고 세션 쿠키 `sb_<코드>`가 발급됩니다.
  - 비밀번호가 없는 인스턴스: 브라우저가 주소창으로 직접 연 페이지(`Sec-Fetch-Dest: document`)에만 시작 화면(200)을 보여 줍니다. **시작하기**를 누르면 `POST /gas2/api/start`가 세션 쿠키 `sb_go_<코드|root>=1`(Path=/, SameSite=Lax, 비밀 아님)을 주고, 그 브라우저 세션 동안은 다시 묻지 않습니다. iframe, 스크립트, API 클라이언트, 테스트는 영향을 받지 않습니다.
  - `/display`(루트 비밀번호로 잠긴 경우)와 세션 모드의 `/inst`도 같은 화면을 쓰고, 왜 묻는지 한 줄로 안내합니다.
  - `/gas2`, `/<코드>/gas2`: 로그온 화면을 직접 엽니다(미리 보기). 로그인이나 시작 뒤에는 그 인스턴스의 패드(`/` 또는 `/<코드>`)로 갑니다.
- **화면**: 현재 시각과 날짜(표시 언어의 로캘), 시간대별 인사(또는 설정한 인사말), 인스턴스 이름과 식별자(루트는 "루트 인스턴스"), 비밀번호 보호 여부, 비밀번호 입력 폼 또는 시작하기 버튼, 한 줄 팁(9초마다 바뀌고 누르면 다음 팁), 오른쪽 위의 🎨 색 테마 고르기와 다크 모드 버튼.
  - 스타일: 뉴모피즘. 색은 sboard 색 테마(`SBUI.palette`, 사용자 지정 테마 포함)에서 가져옵니다.
  - 화면에서 바꾼 색 테마와 다크 모드는 그 브라우저의 `localStorage` `sboard.gas2@<코드|root>`에 기억되고 인스턴스 기본값보다 우선합니다.
- **설정** (인스턴스별, `<data>/gas2/<코드|root>.json`, 인스턴스가 끝나면 삭제): `mode` `system`(기본) | `light` | `dark`, `palette` sboard 색 테마 id(기본 `sboard`), `message` 인사말(최대 120자, 비우면 시간대별 인사), `tips` 한 줄 팁 보이기(기본 true). 예전 파일의 `look`, `skin`은 읽을 때 버립니다.
  - `GET /gas2/api/settings`, `POST /gas2/api/settings` `{ mode?, palette?, message?, tips? }`: 호출한 인스턴스(`X-SB-Instance`) 자신의 설정. 잘못된 값은 400.
- **API**: `POST /gas2/api/start { instance }`(없는 인스턴스 410, 비밀번호가 있는데 로그인하지 않았으면 401), 정적 파일 `GET /gas2/web/*.js|css`(공개).
- **루트 비밀번호 먼저** (`SB_REQUIRE_ROOT_PW=0`이면 끔): 루트 인스턴스에 비밀번호가 없는 동안에는 모든 요청에 gas2가 먼저 답합니다(`setupGate`).
  - 페이지 요청(`/`, `/<코드>`, `/display`, `/inst`, `/gas2` 등)은 비밀번호 설정 폼(새 비밀번호와 확인, `purpose: 'setup'`)이 있는 인사 화면을 403으로 받습니다. 설정 뒤에는 요청했던 페이지로 갑니다(`/gas2`는 `/`).
  - 열려 있는 것: `GET /gas2/web/*`, 인사 화면이 읽는 `/shared/i18n.js`·`/shared/i18n-gas2.js`·`/shared/ui.js`, `/about` 아래, `POST /gas2/api/setup`. 나머지 요청은 모두 403 `{code: "setup"}`입니다(`/api/info`, `/api/login` 포함).
  - `POST /gas2/api/setup { password }`: 루트 비밀번호가 없을 때만(있으면 409), 4–200자. 비밀번호를 저장하고 그 브라우저에 루트 세션 쿠키 `sb_root`를 줍니다.
  - 이 모드에서는 루트 비밀번호를 지울 수 없습니다(`POST /api/instances/root/password {password: null}` → 403). `GET /api/whoami`의 `rootPasswordRequired`가 true이면 패드 메뉴에 `remove password`가 나오지 않습니다.
  - 서버를 처음 켠 뒤 먼저 접속한 사람이 루트 비밀번호를 정합니다. 네트워크에 공개한 서버라면 켜자마자 정해야 합니다.
- **로그인 시도 제한** (`gas2/limit.js`, server.js의 `passwordTry`): 비밀번호를 확인하는 요청(`POST /api/login`, 비밀번호를 보낸 `POST /api/instances/<코드>/term`)에 적용됩니다. 비밀번호가 없는 인스턴스는 세지 않습니다.
  - 키는 `<코드|root>|<클라이언트 주소>`입니다. 그 키의 첫 시도 시각이 기준점이고, 창 n은 `[기준점 + n·10초, 기준점 + (n+1)·10초)`입니다(`SB_LOGIN_SPAN`으로 길이를 바꿈, ms, 테스트용).
  - 한 창에서 2번까지 비밀번호를 확인합니다. 3번째부터는 비밀번호를 확인하지 않고 거절하며, 넘친 시도 하나마다 다음 창을 하나씩 막습니다(3번째 → 다음 창, 4번째 → 그다음 창까지). 막힌 창의 시도는 거절되고 세지 않습니다.
  - 맞는 비밀번호는 그 키를 지웁니다(다음 시도는 새 기준점). 15분 넘게 조용하고 막혀 있지 않은 키도 지웁니다.
  - 거절: 429 `{code: "rate", retryAfter: ms}`와 `Retry-After`(초). 틀린 비밀번호: 401 `{left}`(이 창에 남은 시도), 남은 시도가 0이면 `retryAfter`(다음 창까지 ms)도 줍니다. 틀린 비밀번호의 400ms 지연은 그대로입니다.
  - 인사 화면은 기다려야 할 때(429, 또는 남은 시도 0) 비밀번호 칸과 버튼을 끄고 "N초 뒤에 다시 해 볼 수 있어요"를 1초 단위로 세어 보여 줍니다.

## 표시 언어 (`shared/i18n.js`)

패드, 인사 화면(gas2), witmed가 함께 쓰는 하나의 번역 층입니다. 외부 패키지 없이 브라우저에서만 쓰며, 서버와 MCP 도구 이름, API 식별자, 저장되는 데이터는 바꾸지 않습니다.

- 언어: 주요 언어 ko, ja, en, es (모든 UI 문구), 보조 언어 fr, de, pt (기능 문구만, 나머지는 en으로 대체).
- 카탈로그: `shared/i18n-pad.js` (원문 영어), `shared/i18n-witmed.js`, `shared/i18n-gas2.js` (원문 한국어). 원문이 키이며(`_t('원문', ...인자)`, `{0}` 자리 표시), 뜻이 둘인 짧은 말은 `I18N.tc(문맥, 원문)`.
  6개 열이 모두 있는 행이 기능 문구이고, 3개 열(주요 언어만)인 행은 설명·도움말입니다.
- 정적 마크업: `data-i18n`, `data-i18n-title`, `data-i18n-ph`, `data-i18n-aria`에 원문을 두고 `I18N.apply()`가 채웁니다.
- 설정: `localStorage['sboard.lang']` (같은 서버의 화면이 공유), 없으면 `navigator.languages`, `?lang=xx`는 그 페이지만. 다른 탭의 변경은 storage 이벤트로 따라갑니다.
- 테스트: `test/i18n.test.js` (주요 언어 누락, 보조 언어 전부/없음, 자리 표시와 마크업 보존, 각 화면이 찾는 모든 문구가 카탈로그에 있는지).

## 스펙 해석 메모

- **di-radial 브러시**: 경로까지의 거리가 `[내부 r, 외부 r]` 인 픽셀 → 속이 빈(외곽선) 획. 내부 r=0 이면 mono-radial.
- **modify**: 획 전체에 대해 erase(반지름 Re) 후 draw(반지름 Rd ≤ Re)를 순차 적용. 점마다 교대로 적용하면 다음 점의 지우기가 직전 점의 그리기를 지워버려 획이 남지 않기 때문.
- **기존 세그먼트에 그리기/지우기**: 세그먼트가 선택돼 있으면 `NEW` + `MRG`/`SUB`, 아니면 새 세그먼트로 그리고 지우기는 겹치는 세그먼트마다 `NEW` + `SUB`.
- **플립**은 출력단의 임시 버퍼(마지막 커밋)를 화면에 올리고, 입력단의 점 버퍼/선택 상태/도구 배지를 오버레이로 같이 보여줍니다(화면 없는 입력단용; 메뉴는 보내지 않음). 탐색기에서 플립하면 해당 시점 미리보기.
- 탐색기 진입 시 커밋되지 않은 변경은 먼저 커밋합니다.

## LLM 연동 (MCP)

`mcp/server.js`는 출력단 HTTP API의 클라이언트로 동작하는 MCP 서버입니다(stdio, JSON-RPC, 의존성 없음).
LLM이 그린 획도 패드와 같은 히스토리(`NEW`/`MRG`/`SUB`…)에 커밋되므로 패드·디스플레이·탐색기에서 그대로 보입니다.

```
npm start                                              # 출력단 서버 먼저
claude mcp add sboard -- node C:/path/to/sboardapp/mcp/server.js   # Claude Code에 등록 (SB_URL 기본값 http://localhost:8080)
```

Claude Desktop 등 다른 MCP 클라이언트는 설정 파일에 `{"command": "node", "args": ["<경로>/mcp/server.js"], "env": {"SB_URL": "http://localhost:8080"}}` 형태로 등록합니다.

MCP 서버를 쓰는 에이전트는 항상 **루트 인스턴스**로 취급됩니다. 그래서 디스플레이 플립과 인스턴스·역할·session 모드 관리를 모두 할 수 있습니다.
- 루트 비밀번호를 환경 변수 `SB_PASSWORD`로 넘깁니다. 401을 받을 때 자동으로 로그인합니다. 비밀번호가 없거나 틀리면 도구 결과에 그 이유가 나옵니다. 서버에 아직 루트 비밀번호가 없으면(403 `setup`) 브라우저로 `/gas2`를 열어 정하라고 알려 주고, 로그인 시도 제한(429)에 걸리면 서버가 알려 준 대기 시간을 전합니다.
- 예전의 `SB_INSTANCE`는 더 이상 쓰지 않습니다. 설정돼 있어도 무시하고, 시작할 때 stderr에 안내합니다.

| tool | 내용 |
|---|---|
| `sboard_render` | 캔버스를 PNG로 반환. 좌표 격자(캔버스 좌표 라벨), `boxes`로 세그먼트 번호 표시, `cursor`로 과거 시점 |
| `sboard_get_state` / `sboard_list_canvases` / `sboard_create_canvas` | 상태·목록·생성 |
| `sboard_draw` | 폴리라인 획 → 서버 없이 래스터화해서 `NEW` (+ `merge_into` 시 `MRG`). `inner_radius`로 di-radial. `merge_into: "default"`는 default segment에 넣고, 없으면 같은 커밋에서 만듦(`sboard_draw_lines`·`sboard_text`·`sboard_calc`·`sboard_shape`도 같음) |
| `sboard_draw_lines` | 라인 도구: `src` × `dst` 직선, `cont` 연속선(`closed`로 다각형) |
| `sboard_text` | 텍스트 도구: (x, y)=텍스트 상자 좌상단, `size`(기본 36), 단선 벡터 폰트로 래스터화 |
| `sboard_hangul_segment` / `sboard_hangul_compose` | 한글 IME([아래](#한글-ime-mcp)): 분절(글자 → 자모 구조 데이터 JSON) / 조합(구조 데이터 또는 `text` → 자모 벡터 폰트로 그림, 새 세그먼트) |
| `sboard_calc` | 계산기(`client/calc.js` 공용): 수식 평가, `place`를 주면 `수식 = 결과`(또는 결과만)를 캔버스에 씀 |
| `sboard_graph` | 그래프 도구: f(x)를 (x, y, w, h) 상자에 그림, `x_range`/`y_range`, `integrate:[a,b]`로 면적 음영 + 적분값 |
| `sboard_erase` | 지우개 경로 → 겹치는 세그먼트마다 `NEW` + `SUB` |
| `sboard_segment` | delete / move / resize / duplicate / merge / subtract (`#n` 번호로도 지정 가능) |
| `sboard_shape` | 도형 도구(`shared/shapes.js` 공용): `kind`(vline, hline, angle, circle, ellipse, rect, square, para, rhombus, rtri)와 `points`(2–3개, 패드와 같은 순서·성분 규칙). angle은 `angle` + `angle_unit`(deg 기본 / rad) |
| `sboard_dynamics` | segment dynamics: `clear_default`, `detach_default`, `merge_all`, `merge_small`(`max_size`, 기본 64), `capture`(`region` + `segments`, `CAP`), `extract`(`x, y, w, h`, `segments` 생략 시 영역과 겹치는 전부; 채운 세그먼트 + `CAP` + `SUB`), `top` / `bottom`(`segments` 생략 시 default; `ORD`). 패드와 같은 엔트리를 만듦 |
| `sboard_exchange` | MCP 서버가 도는 컴퓨터의 파일로 내보내기/가져오기. `export`: `what`(canvas / segment / snippet) × `format`(skbd, sbml, png, pdf; 생략 시 경로 확장자, 그 밖엔 skbd). jpeg·webp는 브라우저 패드만 만들 수 있어 거부. `import`: `.skbd`/`.sbml` → `/api/import`(`name` = 새 캔버스 id 또는 스니펫 이름), png/jpeg/webp/pdf → (`x`, `y`)에 attachment 세그먼트(미리보기: PNG는 디코드해서 캔버스 60% 안에 맞춘 그림, 그 밖은 파일 이름 카드) |
| `sboard_history` / `sboard_undo` | 히스토리 읽기, 커서 이동(분기 없음) |
| `sboard_flip` | 디스플레이 갱신 (자동 플립이 꺼져 있으면 커밋 결과에 안내). `viewport: [x, y, w, h]`로 그 부분만 확대해 보여 줌(UI 상태의 뷰포트, 히스토리에 기록 안 함) |
| `sboard_canvas` | 캔버스 단위 작업: `resize`(`width`, `height`; approval + `POST …/resize`, 히스토리에 tmp NEW + CSZ + DEL), `continue`(새 캔버스에서 계속하기 = migrate), `to_snippet`(모든 세그먼트를 z-순서로 합성해 잉크 영역으로 잘라 스니펫으로, 히스토리에는 기록 안 함), `cleanup`(참조 없는 원본 정리 = gc), `delete` |
| `sboard_snippet` | 스니펫: `list`(보이는 저장소 전부), `save`(커밋된 세그먼트 → 스니펫), `load`(스니펫 → (`x`, `y`)에 새 세그먼트, 커밋), `publish`(session 모드: 내 저장소나 직계 하위의 스니펫을 공용으로, `comment`, `as`), `delete`. `store`로 저장소 지정 |
| `sboard_settings` | 서버 설정 보기·바꾸기: `auto_flip`, `instance_caps`(일반 모드의 새 인스턴스 권한) |
| `sboard_session` | session 모드 상태 보기(`status`)·켜기(`on`)·끄기(`off`). 결과에 인스턴스 트리(역할·실질적 상위 포함)가 나옴. 일반 모드에서는 인스턴스별 capability 목록 |
| `sboard_instance` | 인스턴스 관리: `create`(`name`, session 모드면 `parent`·`role`), `rename`, `assign_role`(`role` 프리셋 id 또는 null), `delegate`(`parent` 코드 또는 null = 루트 바로 밑), `end`(루트 권한으로 강제 종료), `password`(`password` 또는 null; `code: "root"`도 가능), `caps`(일반 모드의 capability 목록) |
| `sboard_role` | 역할 프리셋: `list`(source role tag 목록), `preview`/`build`(`commits` = 태그 id 목록의 목록, `override` = `{add, remove}`; build는 `root_<name>`으로 저장), `delete`(`name` = 프리셋 id) |

- 캔버스를 생략하면 디스플레이에 떠 있는 캔버스(없으면 최신)를 씁니다. 마이그레이션된 캔버스는 이어진 캔버스로 따라갑니다.
- MCP 도구는 커밋 직전에 캔버스 전체를 다시 읽고 그 최신 상태 위에서 엔트리를 만듭니다(커밋 절차 1단계). 그사이 사람이 커밋해 409를 받으면 패드의 FLIP에 해당하는 받아오기를 자동으로 하고, 최신 상태에서 다시 만들어 최대 3번 재시도합니다.
- 서버의 `GET /api/canvases/<id>/render.png?grid=100&boxes=1&max=1568&cursor=N` 은 MCP 없이도 쓸 수 있습니다.
- 텍스트는 브라우저 폰트 대신 `shared/strokefont.js`의 단선 폰트로 그립니다: 인쇄 가능한 ASCII와 수학 기호(π √ ∫ × ÷ ± ≤ ≥ ≠ ≈ ° ∞ θ Δ → ² ³). 한글 등 그 밖의 글자는 빈 상자로 그려지고 결과에 안내됩니다.
- 그래프는 패드의 그래프 도구와 같은 계산(`client/calc.js`)과 모양(반투명 카드, 격자, 축, 눈금, 캡션)을 `mcp/math.js`에서 canvas 없이 재현합니다.
- MCP로 skbd-web과 skbd-session의 기능을 모두 씁니다. 화면에만 있는 기능은 이렇게 대신합니다: 뷰포트는 `sboard_flip`의 `viewport`, 커밋/플립/클리어 버튼은 각 도구의 커밋과 `sboard_flip`, 히스토리 탐색기는 `sboard_history`/`sboard_undo`.
- 브라우저가 필요한 것만 패드에서 합니다: jpeg·webp 내보내기(브라우저 인코더 사용).

### 한글 IME (MCP)

MCP용 한글 벡터 폰트와 음소 분해 IME입니다(`shared/hangul.js`, 글꼴 읽기 `shared/ttf.js`, 도구는 `mcp/server.js`). 단선 폰트(`strokefont.js`)에 없는 한글을 LLM이 캔버스에 쓰게 합니다.

- **글꼴**: 일반 한글 TrueType 글꼴로 글자를 "출력·캡처"합니다. 의존성 없이 `.ttf`와 `.ttc`(첫 글꼴)의 glyf 윤곽을 읽고(cmap 4/12, 복합 글리프), nonzero 규칙으로 래스터화합니다. CFF 윤곽(`.otf`)은 받지 않습니다. 순서: 도구의 `font` 인자 → `SB_HANGUL_FONT` → 시스템 글꼴(맑은 고딕, 굴림, Apple SD 산돌고딕 Neo, AppleGothic, 나눔고딕, 은돋움, 백묵 굴림, 바탕).
- **틀**: 꽉 찬 음절 몇 개(갊 뷁 쀍 힣 …)의 잉크를 감싸는 정사각형을 그 글꼴의 글자 틀로 정하고, 모든 글자를 이 틀(N = 90 px)에 찍습니다. 그래서 자모의 위치가 글꼴이 놓은 자리 그대로 남습니다.
- **자모 그림(미리 저장)**: 호환 자모 51자(ㄱ…ㅣ)를 하나씩 따로 찍어 잉크 상자로 자른 그림을 저장합니다. 글꼴은 자리에 따라 자모 모양을 바꾸므로(가의 ㄱ은 비스듬하고, 고의 ㄱ은 평평함), 구별하기 쉬운 자모(ㅏ ㅗ ㅜ ㅣ ㅡ ㅇ, 획 하나씩)와 짝지은 간단한 음절(가, 기, 고, 구, 강, 공, 과, 긔 / 악, 옥, 왁 / 아, 앙)을 찍고, 그 자모를 뺀 나머지를 같은 자모의 또 다른 그림으로 저장합니다. 획이 깔끔하게 나뉘지 않는 음절은 건너뜁니다. 글꼴마다 한 번(맑은 고딕 약 0.3초) 만들고, MCP 프로세스가 기억합니다.
- **분절**: 글자 틀을 조각(토큰)으로 나눕니다.
  1. 위에서 아래로 9등분하고, 각 행을 좌우로 3등분합니다.
  2. 1–3행과 7–9행은 같은 열끼리 합칩니다.
  3. 5행의 1–3열을 한 조각으로 합친 뒤 좌우로 2등분합니다.

  결과는 **14조각**입니다: 상단 토큰 1/2/3, 4행 4/5/6, 5행 7|8, 6행 9/10/11, 하단 12/13/14. (명세의 결과 줄은 "13조각, 중간 4–10"이지만 3단계의 2등분을 따르면 14조각이 됩니다.) 5행을 둘로 나누었기 때문에, 위아래로 긴 자모 둘(가의 ㄱ과 ㅏ)이 가운데 행을 하나씩 지날 수 있습니다.
- **대조**: 인접한 조각 2개 이상의 연결된 조합(3,669가지)이 후보입니다. 후보의 잉크는 두 가지로 봅니다.
  - **획**: 그 조각들 안에 40 % 이상 들어 있는 연결된 잉크 덩어리 전체.
  - **영역**: 조각 경계로 자른 잉크. 두 자모의 획이 붙어 있을 때(와의 ㅇ·ㅗ, 국의 ㄱ·ㅜ·ㄱ) 씁니다.

  잉크를 그 상자에 맞게 늘인 자모 그림과 비교합니다. 점수는 최대 32 px로 줄여 1 px 허용 오차를 둔 Dice 값이고, 가로세로 비가 많이 다르면 깎고, 그림이 여럿이면 가장 높은 것을 씁니다. 점수가 기준치(기본 0.75) 이상인 후보만 쓰며, 쓴 조각과 잉크는 제외합니다.
  - **기본(힌트) 모드**: 유니코드 분해로 아는 그 글자의 자모(초성·중성·종성)를 놓을 자리를 그림이 정합니다. 가장 좋은 것부터 고르면 한 자모가 다른 자모에게 필요한 조각을 가져가므로, 조각과 잉크가 겹치지 않는 조합 전체를 탐색합니다. 우선순위는 놓인 자모 수가 많은 것, 그다음 점수 + 0.5 × 덮은 잉크 − 0.5 × 역할의 기본 자리에서 떨어진 거리(각의 두 ㄱ 구별)가 큰 것입니다. 획 후보로 먼저 해 보고, 다 놓이지 않으면 영역 후보까지 넣어 처음부터 다시 합니다. 복합 자모(ㄲ ㄺ ㅘ …)가 통째로 맞지 않으면 조각(ㄱ+ㄱ, ㄹ+ㄱ, ㅗ+ㅏ)으로 해 보고, 그래도 맞지 않는 자모는 기본 배치(`matched: false`)를 씁니다.
  - **blind 모드**(실험적): 51자 모두를 후보로 두고 가장 좋은 것부터 고릅니다. 역할은 위치로 정합니다(모음 = 중성, 모음 아래의 자음 = 종성).
- **구조 데이터**(분절 결과, 조합의 입력): `{ char, parts: [{ jamo, role: initial|medial|final, tokens: [..], box: [x0, y0, x1, y1](틀 안 0..1), score, matched, of? }], complete, unmatchedInk, source }`. `of`는 복합 자모를 조각으로 놓았을 때 원래 자모입니다. `complete`는 모든 자모가 맞고, 남은 잉크가 10 % 이하라는 뜻입니다. 한글이 아닌 글자는 `{ char }`입니다.
- **조합**: 자모마다 단선 벡터 폰트(0..10 상자, 기본 자모 24자 + 겹자음·겹모음은 조각을 나란히 / 가로+세로로)의 획을 `box`에 맞게 늘여 그립니다. 펜 반지름만큼 안쪽으로 넣고, 펜보다 얇은 상자는 가운데 선으로 그립니다. 한 글자는 `size` px 정사각형이고, 한글이 아닌 글자는 `strokefont.js`, 공백·줄바꿈도 됩니다. `sboard_text`처럼 새 세그먼트 하나로 커밋합니다(`merge_into` 가능).
- **결과**(맑은 고딕, 무작위 음절 300개): 힌트 모드 95 %가 complete, 평균 약 0.25초/글자, 결과는 글자별로 캐시합니다. 굴림 95 %, 바탕(붓글씨 같은 명조) 70 %. blind 모드는 맑은 고딕에서 약 절반이 맞습니다.
- 도구 출력에는 조각 그림(`ㄱㄱㅏ / ··ㅏ / ·|ㅏ / ··· / ···` — 상단 / 4행 / 5행 좌|우 / 6행 / 하단)과 조합 도구에 넘길 JSON이 들어 있습니다. LLM이 JSON의 상자를 고쳐서 넘겨도 됩니다.

## 단일 실행 파일 빌더 (`tools/build-exe.js`)

- skbd-web(패드·출력 화면), skbd-session, 인사 화면(gas2), MCP 서버를 실행 파일 하나로 만듭니다. 실행 파일은 빌드할 때 이 저장소의 파일로 만들어지며, 저장소에는 빌드 결과물을 넣지 않습니다(`dist/`, `build/`는 gitignore). 사용자가 `npm run build:exe`로 직접 만들어 배포합니다.
- Node의 단일 실행 애플리케이션(SEA)을 씁니다. 순서:
  1. `node build.js`: 패드를 HTML 한 파일로(`public/index.html`).
  2. 번들: `server.js`, `mcp/server.js`에서 `require('./…' | '../…')`를 따라가며 찾은 로컬 모듈(`gas2/server.js`, MCP의 한글 IME `shared/hangul.js`·`shared/ttf.js` 포함)을 저장소 경로를 키로 한 스크립트 하나로 묶고, 작은 모듈 로더와 런처를 붙입니다. SEA 스크립트는 Node 내장 모듈만 `require`할 수 있기 때문입니다. `node --check`로 문법을 확인합니다.
  3. 에셋: 서버가 내보내는 파일을 저장소에서 찾아 넣습니다(`public/index.html`, `display/display.html`, `shared/*.js`, `about/*.html|css|js`(`make-shots.js` 제외), `about/img/*.webp`, `gas2/web/*`).
  4. `node --experimental-sea-config`로 SEA blob(번들 + 에셋)을 만듭니다.
  5. Node 실행 파일(기본: 빌드에 쓴 node, `--node`로 지정) 사본에 blob을 넣습니다.
     - Windows(PE): `tools/sea-pe.js`가 외부 도구 없이 넣습니다. Authenticode 서명을 떼고(더는 맞지 않음), 새 섹션 `.sbsea`에 기존 리소스(아이콘, 버전 정보, 매니페스트 — 데이터도 복사)와 `RT_RCDATA/NODE_SEA_BLOB/0`(blob)을 담은 완전한 리소스 섹션을 만들어 리소스 데이터 디렉터리가 그 섹션 전체를 가리키게 합니다. 그다음 퓨즈 `NODE_SEA_FUSE_…:0`을 `:1`로 바꾸고, 이미지 크기와 체크섬을 고칩니다. 기존 섹션은 옮기지 않습니다.
       - 리소스 데이터가 디렉터리 범위 밖(옛 `.rsrc`)에 남으면 Windows가 "올바른 Win32 응용 프로그램이 아님"으로 거부하므로, 데이터를 모두 새 섹션으로 옮깁니다.
     - macOS·Linux: `--postject`가 있을 때만 `npx --yes postject`로 넣습니다(내려받음). macOS는 그 전후로 `codesign --remove-signature` / `codesign --sign -`. 이 경로는 아직 시험하지 않았습니다.
- 런처(실행 파일 안):
  - `<exe> [--port N] [--data DIR] [서버 옵션]`: 서버.
  - `<exe> mcp`: MCP 서버(stdio). `SB_URL`로 서버 주소를 정합니다.
  - `<exe> --help` / `--version`(버전, 빌드 날짜, node 버전).
  - 모듈의 `__dirname` 기준은 실행 파일이 있는 폴더입니다. 그래서 데이터 기본값은 실행 파일 옆 `data/`이고, `--data` / `SB_DATA`로 바꿉니다.
  - 에셋 파일 경로(실행 파일 폴더 기준)를 읽는 `fs.readFileSync` / `fs.readFile` / `fs.existsSync`는 `node:sea`의 에셋으로 응답합니다. 그 밖의 경로(데이터)는 실제 파일 시스템입니다. 서버 코드는 바꾸지 않았습니다.
- 결과물은 서명되지 않았습니다(SmartScreen·백신 경고 가능, 필요하면 `signtool`로 서명). 빌드한 운영체제·CPU용만 만들어집니다.
- 테스트 `test/exe.test.js`(`npm run test:exe`, `npm test`에는 넣지 않음 — 약 90 MB 파일을 만듦): 퓨즈와 리소스 확인, `--version`/`--help`, `--port`·`--data`로 서버 실행, 내장 파일(패드, 출력 화면, shared, 소개 페이지와 그림) 응답, 데이터 폴더에 캔버스 저장, `mcp` 하위 명령으로 MCP 초기화·도구 목록·도구 호출.
