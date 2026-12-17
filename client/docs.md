sboard 패드 사용 안내입니다. 섹션 제목을 누르면 펼쳐지고 다시 누르면 접힙니다. 메뉴를 연 채로 `? docs`를 누르면(또는 **F1**) 그 메뉴의 섹션이 펼쳐진 채로 열립니다. 더 자세한 내용은 저장소의 README `판서 안내` 장에 있습니다.

## start — 화면 구성과 메뉴

| 영역 | 내용 |
|---|---|
| 세션 정보 | 캔버스 이름, 연결 상태(● 연결 / ○ 오프라인), 인스턴스, 지금 도구, 모드 |
| 메뉴 | 슬릿 모양 칸으로 된 메뉴. integrated·synced 모드에서는 캔버스 위 팝업, local-cached·dedicated 모드에서는 옆의 별도 화면 |
| 캔버스 | 펜·손가락으로 쓰는 곳 |
| 버튼 드로어 | 캔버스 아래에 겹쳐 열림: commit, clear, 리비전, FLIP |
| 드로어 손잡이 | 캔버스 바로 아래 `︿` / `﹀` — 드로어 열기·닫기 |
| 도구 배지 | 캔버스 구석에 지금 도구와 커밋 안 한 변경 수 |

- 첫 화면에는 draw, line, segment, calc, shape, text, undo, redo, history, canvas, viewport, exchange, dynamics, settings 칸이 있습니다. 메뉴를 쓰는 동안에도 캔버스에 계속 쓸 수 있습니다.
- `▸`가 붙은 항목은 하위 메뉴를 엽니다. 위·아래 여백의 `◀ back`으로 돌아가고, 항목이 많으면 `▲` / `▼ scroll`로 넘깁니다.
- 강조 색(기본 파랑) 칸은 "지금 켜져 있음/선택됨"입니다.
- `☰ fold`로 메뉴를 세션 정보 한 줄로 접고 `☰ menu`로 펼칩니다. 접힘 상태는 인스턴스별로 기억됩니다.
- 안내 메시지는 캔버스 위쪽 가운데에 잠깐 떴다 사라집니다.

## drawer — commit · clear · FLIP

| 버튼 | 탭 | 길게 누르기 |
|---|---|---|
| **commit** | 지금까지 쓴 것을 서버에 저장 | — |
| **clear** | 커밋 안 한 변경과 찍어 둔 점을 버림 | 캔버스 전체 지우기 (히스토리로 되돌릴 수 있음) |
| **FLIP** | 출력 화면을 마지막 커밋 상태로 갱신 | 커밋하고 세션 종료 |

- 가운데 글자는 리비전(`rev 지금 위치/전체 · v버전 · c압축 횟수`)과 커밋 안 한 변경 수입니다.
- **commit**이 강조되어 있으면 보낼 것이 있다는 뜻입니다. 그사이 다른 사람이 커밋했다면 커밋이 거부되고 FLIP이 강조되며 "server has vN — FLIP to fetch"가 보입니다. FLIP으로 받아온 뒤 다시 commit하세요. 내 작업은 패드에 남아 있습니다.
- **FLIP**은 커밋된 내용과 찍어 둔 점·선택 표시를 출력 화면에 올립니다. 메뉴와 키보드는 나가지 않습니다. 인스턴스 패드에서는 내 패드 안에서만 동작하고, 출력 화면은 진행자가 넘깁니다.
- 커밋 전에 브라우저를 닫아도 작업은 그 기기에 임시 저장되어 다음에 복구됩니다. 다른 기기에는 커밋해야 보입니다.

## draw — 손으로 쓰기

1. 메뉴 → ✎ draw → `draw`를 고르고 캔버스에 끌어 씁니다.
2. 굵기는 `brush r`, 색은 `color`(검정·빨강·파랑·초록·주황·보라·흰색)에서 고릅니다.
3. `hollow r`을 0보다 크게 하면 속이 빈 외곽선 획이 됩니다.

- `erase`는 끌고 지나간 자리를 지웁니다(`eraser r`, `eraser hollow r`).
- `modify`는 지나간 자리를 지운 뒤 가는 획으로 다시 그려 "고쳐 쓰기"를 합니다(`modify ✕ r` 지울 굵기, `modify ✎ r` 그릴 굵기).

> 세그먼트가 선택되어 있으면 새 획은 그 세그먼트에 합쳐지고, 지우개도 그 세그먼트만 지웁니다. (→ segment, dynamics)

## line — 곧은 선 긋기

**src × dst** — 모든 시작점에서 모든 끝점으로 선을 긋습니다.
1. ╱ line → `src point`를 고르고 시작점을 탭합니다(여러 개 가능).
2. `dst point`를 고르고 끝점을 탭합니다.
3. `draw N×M`을 누르면 N×M개의 선이 그려집니다.

**continuous** — 찍은 점을 차례로 잇는 꺾은선입니다.
1. `continuous`를 고르고 꼭짓점을 차례로 탭합니다.
2. `finish cont.`를 누르거나 다른 도구를 고르면 그려집니다.

- 굵기는 `line r`. `auto clear`가 켜져 있으면 그은 뒤 점이 지워지고, 꺼 두면 같은 점으로 다시 그을 수 있습니다. `clear buf`는 점만 지웁니다.

## shape — 도형 그리기

1. △ shape → 도형을 고릅니다.
2. 캔버스에 점을 차례로 탭합니다. 배지에 다음에 찍을 점이 나옵니다(예: `point 2/3: width point (x only)`).
3. 마지막 점을 찍으면 그려집니다. 굵기는 `line r`, 색은 draw의 `color`.

| 도형 | 찍는 점 (순서대로) |
|---|---|
| vertical line | 시작점 → 높이 기준점(높이만) |
| horizontal line | 시작점 → 너비 기준점(가로만) |
| angle | 한쪽 끝점 → 꼭짓점(가로만) → 끝점(가로와 위·아래만) |
| circle | 중심 → 원 위의 한 점 |
| ellipse | 중심 → 가로 반지름 점(가로만) → 세로 반지름 점(세로만) |
| rectangle | 왼쪽 위 → 오른쪽 변(가로만) → 아래 변(세로만) |
| square | 왼쪽 위 → 오른쪽 아래 |
| parallelogram | 왼쪽 변 위 끝 → 왼쪽 변 아래 끝 → 윗변 오른쪽 끝(가로만) |
| rhombus | 위 꼭짓점 → 오른쪽 꼭짓점 |
| right triangle | 빗변 위 끝 → 빗변 아래 끝 |

- 각의 크기는 `angle`에 입력합니다(`pi/4` 같은 식도 됨). `unit`으로 도와 라디안을 바꿉니다.
- 잘못 찍었으면 `clear points`로 처음부터 다시 찍습니다.

## text — 글자 넣기

1. 메뉴 → T text를 누릅니다.
2. 글자 상자의 왼쪽 위가 될 곳을 탭합니다.
3. 화면 키보드나 입력 칸으로 입력하고 ⏎(Enter)를 누릅니다.

- 색은 draw의 색, 크기는 ⚙ settings → `text size`(16–96px)를 따릅니다.
- 한글은 위쪽 입력 칸을 탭해 시스템 키보드로 입력하세요. (→ keyboard)

## calc — 계산기와 그래프

**계산기**
1. ∑ calc → `expr`을 누르고 수식을 입력하면 바로 계산됩니다.
2. `angle`로 각도 단위(RAD/DEG)를 바꿉니다.
3. `result → text`(결과만) 또는 `expression → text`(`수식 = 결과`)를 누르고 위치를 탭하면 캔버스에 들어갑니다.

- 연산: `+ - * / % ^ !`, 괄호, `3x`·`2pi`처럼 곱셈 생략
- 함수: `sin cos tan asin acos atan sqrt cbrt abs exp ln log log2 floor ceil round min max mod hypot atan2 gamma fact ncr npr` 등
- 상수: `pi e tau phi`, 직전 결과 `ans`

**그래프** (∑ calc → `graph ▸`)
1. `f(x) =`에 식을 넣거나 `presets`에서 고릅니다.
2. `x range`에 `-5,5`처럼 범위를 넣습니다. `y range`는 비워 두면 자동입니다.
3. 면적을 보이려면 `integrate`를 켜고 `∫ from a to b`에 구간을 넣습니다.
4. `place graph on canvas`를 누르고 그래프 상자의 두 모서리를 탭합니다.

## segment — 그림 조각 다루기

모든 그림은 **세그먼트**라는 사각형 조각으로 저장됩니다. ▣ segment에서 도구를 고른 뒤 캔버스를 탭합니다.

| 도구 | 하는 일 |
|---|---|
| select / select add | 잉크를 탭해 고르기 / 여러 개 고르기(탭할 때마다 추가·해제) |
| unselect | 선택 해제 |
| create | 두 모서리를 탭해 빈 세그먼트 만들기. 그 안에 그린 획이 한 조각으로 모임 |
| remove | 선택한 것 지우기 |
| resize | 새 오른쪽 아래를 탭(왼쪽 위 고정, 줄이면 바깥은 잘림) |
| position | 새 왼쪽 위를 탭해 옮기기 |
| duplicate | 복제본의 왼쪽 위를 탭 |
| merge / subtract | 처음 고른 것에 나머지를 합치기 / 겹친 부분 오려 내기 |
| to snippet / from snippet | 스니펫으로 저장 / 불러와 붙일 위치를 탭 |
| ink | 새 획을 선택한 세그먼트에 넣을지(into selected), 늘 새로 만들지(always new) |

- "이 부분만 지우고 싶다"면 그 세그먼트를 선택한 뒤 지우개를 씁니다.

## dynamics — segment dynamics

세그먼트를 편하게 쓰도록 돕는 확장 기능입니다. 기본으로 켜져 있고 segment 메뉴의 `disable dynamics`로 끕니다.

- **default segment**: 캔버스 크기의 기본 세그먼트입니다. 아무것도 선택하지 않으면 이것이 선택된 것처럼 동작해, 새 획은 그 안으로 모이고 지우개는 그 안만 지웁니다. 글자·그래프·첨부는 따로 남아 지우개에 지워지지 않습니다.
- 새 획은 커밋할 때 한꺼번에 기본 세그먼트에 합쳐집니다("N waiting to merge at commit").
- 세그먼트를 선택한 채 그은 새 획은 선택에 자동으로 더해지고(select add), 커밋할 때 처음 선택한 세그먼트에 합쳐집니다. 그 선택 표시는 select add 도구를 골랐을 때만 보입니다.

| 항목 | 하는 일 |
|---|---|
| default segment: enabled / disabled | 자동 선택 켜고 끄기 |
| clear default segment | 기본 세그먼트를 비우고 새로 만들기 |
| detach default segment | 지금 기본 세그먼트를 보통 세그먼트로 떼어 두고 빈 것을 새로 만들기 |
| merge all / merge small segments | 모든 세그먼트 / 작은 세그먼트만 기본 세그먼트에 합치기 |
| capture into a new segment | 처음 고른 세그먼트 영역 안의 나머지 내용을 새 세그먼트로 복사 |
| extract segment | 왼쪽 위·오른쪽 아래를 탭한 영역을 새 세그먼트로 떼어 내기 |
| put segment on top / on bottom | 겹칠 때 보이는 순서 바꾸기 |

## undo · redo — 되돌리기와 다시 하기

- 메뉴 → ↶ undo / ↷ redo, 또는 키보드 `Ctrl+Z` / `Ctrl+Shift+Z`(`Ctrl+Y`). 획 하나, 세그먼트 작업 하나가 한 단계입니다.
- 되돌린 뒤 새로 쓰면 다시 하기 기록은 사라집니다.
- 한 단계씩 되돌릴 수 있는 범위는 지금 변경과 바로 전 커밋 하나입니다. 그보다 앞으로는 커밋 하나씩(합친 변경을 한 번에) 되돌립니다. 서버에서 받아온 직후에는 지금 변경까지만 한 단계씩 됩니다.
- 합치기(merge)를 되돌리면 합쳐졌던 세그먼트가 모두 select add로 선택되어, commit 때 다시 자동으로 합쳐집니다. 선택 표시는 보이지 않고, 따로 두려면 segment → unselect로 풉니다.
- 되돌린 것은 다음 commit 때 서버에 보내집니다.
- commit은 마지막 커밋 이후의 변경을 모두 더해 **한 번의 변경**으로 보냅니다(서버 기록에는 한 줄).

## history — 히스토리 탐색기

1. 메뉴 → ⟲ history. 커밋 안 한 변경이 있으면 먼저 커밋됩니다.
2. `◀ undo` / `▶ redo`로 커밋 하나씩, `⏮ oldest` / `⏭ latest`로 처음과 끝으로 갑니다. 맨 위 줄에 그 커밋이 무엇이었는지 나옵니다.
3. `✔ set here`를 누르면 캔버스가 그 시점으로 돌아가고 서버에도 반영됩니다. `✕ leave unchanged`는 아무것도 바꾸지 않고 나옵니다.

- 탐색 중 FLIP을 누르면 그 시점의 미리보기가 출력 화면에 나갑니다.
- `set here`는 그 시점의 모습을 새 변경 하나로 커밋합니다. 그 뒤의 기록은 지워지지 않고 남습니다.

## canvas — 캔버스 관리

| 항목 | 하는 일 |
|---|---|
| save | 커밋 (commit 버튼과 같음) |
| sync now | 서버에서 바로 최신 내용 받기 |
| load ▸ | 다른 캔버스로 전환 |
| new canvas ▸ | 새 캔버스. W/H를 넣거나 −/+로 조정, `presets`에서 크기 고르기 |
| resize canvas ▸ | 현재 캔버스 크기 변경 (커밋해야 반영, 되돌리기 가능) |
| delete ▸ | 캔버스 삭제 — **되돌릴 수 없습니다** |
| canvas → snippet | 캔버스 전체를 스니펫으로 저장 |
| continue on a new canvas | 지금 모습 그대로 새 캔버스에서 이어 쓰기 (기록은 새로 시작) |
| clean up unreferenced sources | 더는 쓰지 않는 이미지 정리 |

## viewport — 일부 확대해서 쓰기

1. ⛶ viewport → `enable viewport ▸`.
2. 보여 줄 영역의 크기를 정하고 `⌖ place`를 누릅니다.
3. 캔버스에서 영역의 왼쪽 위가 될 지점을 탭합니다.

- 확대된 채로 그대로 쓸 수 있고, 출력 화면도 같은 부분을 보여 줍니다. 그림과 기록은 바뀌지 않습니다.
- `resize viewport`로 크기, `set viewport position`으로 위치를 바꾸고, `disable viewport`로 전체 보기로 돌아갑니다. 캔버스를 바꾸면 꺼집니다.

### auto viewport — 1/2ⁿ 프리셋으로 빠르게

⛶ viewport → `⚡ auto viewport ▸`. 모든 크기는 1/K(K = 1, 2, 4, 8, 16, 32, 64)입니다.

- `W 1/K`, `H 1/K` 칸을 누를 때마다 가로·세로 배율이 다음 값으로 바뀝니다. 아래 동작 칸이 그 값을 바로 씁니다.
- `⌖ anchor`: 기준점(왼쪽 위, 오른쪽 위, 왼쪽 아래, 오른쪽 아래)을 정합니다.
- `create viewport`: 캔버스의 1/K × 1/K 크기 뷰포트를 기준점 모서리에 만듭니다.
- `resize viewport`: 캔버스 크기의 1/K × 1/K로 바꿉니다. `modify viewport geometry`: 지금 뷰포트 크기의 1/K × 1/K로 바꿉니다. 둘 다 뷰포트의 기준점 모서리는 그대로 둡니다.
- `← → ↑ ↓ scroll`: 이전 영역과 `overlap 1/K`(1/2, 1/4, 1/8)만큼 겹치게 옮깁니다. 캔버스 가장자리에서 멈춥니다.
- 설정은 기억됩니다.

## exchange — 내보내기와 가져오기

| 형식 | 내용 | 가져오기 |
|---|---|---|
| `.skbd` | sboard 파일(JSON): 히스토리, 그림, 첨부 원본까지 | 됨 |
| `.sbml` | `.skbd`와 같은 내용을 XML로 | 됨 |
| `.png` `.jpg` `.webp` | 그림 한 장 | 첨부로만 |
| `.pdf` | 그림 한 장을 한 페이지에 | 첨부로만 |

- **내보내기**: `export canvas` / `export segment`(먼저 선택) / `export snippet`. 커밋된 내용만 나가므로 먼저 커밋하세요.
- **가져오기** (`import file…`): 캔버스 파일은 새 캔버스가 되고, 스니펫·세그먼트 파일은 스니펫이 됩니다.
- **첨부** (`attach file…`): png, jpeg, webp, pdf를 고른 뒤 왼쪽 위가 될 곳을 탭합니다. 첨부를 선택하면 `open original`로 원본을 받을 수 있습니다.

## keyboard — 화면 키보드와 입력 칸

이름·글자·수식을 넣을 때 메뉴에 6칸 키보드가, 화면 위쪽에 입력 칸이 함께 열립니다. 둘은 같은 내용을 공유합니다.

- **6칸 키보드**: `a`(a–f), `g`(g–l), `m`(m–r), `s`(s–x)를 눌러 묶음을 연 뒤 글자를 고릅니다. `y` 칸에 y, z, ␣, ⌫, ⏎, ⇧가, `0` 칸에 숫자·기호와 `esc`가 있습니다.
- **입력 칸**: 키보드가 있는 기기에서는 그대로 치면 됩니다. 휴대폰·태블릿에서는 입력 칸을 탭하면 시스템 키보드가 열립니다. 한글 조합, 붙여넣기가 되고 **Enter**로 완료, **Esc**로 취소합니다.

## settings — 모드와 색 테마

**pad mode** — 누를 때마다 다음 모드로 바뀝니다.

| 모드 | 패드에 보이는 것 |
|---|---|
| `integrated` (기본) | 쓰는 즉시 모든 것 |
| `synced` | 커밋된 내용만 (출력 화면과 같은 모습) |
| `local-cached` | 펜이 지나간 자국만 |
| `dedicated` | 아무것도 (입력만 받음) |

**색 테마**
- `light / dark`로 바로 바꾸고, `theme ▸`에서 모드(◐ dark, ☀ light, ⚙ system)와 분위기별 프리셋을 고릅니다.
- `＋ new preset`으로 액센트·세컨더리·포인트 컬러와 액센트 효과를 골라 나만의 프리셋을 만듭니다. 고르는 대로 미리 보이고, `✓ save the preset`으로 저장합니다.
- 테마는 메뉴·드로어·알림 색만 바꿉니다. 판서 내용(잉크와 캔버스 바탕)은 그대로입니다.

**그 밖의 항목**
- `auto sync`: 서버에서 자동으로 받아오는 간격(off / 5 / 15 / 60초)
- `output auto-flip after commit`: 커밋하면 출력 화면도 바로 넘길지(서버 설정)
- `text size`: text 도구의 글자 크기
- `server` / `reconnect`: 접속할 서버 주소, 다시 연결
- `instance ▸`: 인스턴스와 권한 (→ instance)

## instance — 인스턴스와 권한

- 인스턴스는 같은 서버에 띄운 패드 하나입니다. 주소 끝(`/mango4821`)이 이름표이고, 모드·도구 설정·커밋 전 작업이 따로 저장됩니다.
- ⚙ settings → `instance ▸`에서 `new instance`, `instances ▸`(이동), `rename`, `password ▸`, `end this instance`를 씁니다.
- 출력 화면을 넘길 수 있는 것은 루트 패드(`/`)뿐입니다.

| 권한 | 할 수 있는 일 |
|---|---|
| `sync/read` | 캔버스 불러오기, 동기화 |
| `sync/write` | 커밋 |
| `sys/segment` | 그리기·지우기·글자·그래프·세그먼트 편집 |
| `sys/canvas` | 캔버스 만들기·크기 바꾸기 |
| `sys/destructive` | 캔버스 삭제, 다른 인스턴스 종료 |

- 권한이 없으면 "lacks the sys/segment capability"처럼 빠진 권한 이름이 안내됩니다.
- **session 모드**에서는 권한 대신 **역할**이 적용됩니다. `instance ▸`의 `role:` 줄에서 내 역할을, `effective parent:` 줄에서 나를 관리하는 인스턴스를 확인합니다. 조장이라면 `instances ▸`에서 아래 인스턴스에 역할을 주고, `roles ▸`에서 역할을 만듭니다.
- "login required — tap to sign in"이 뜨면 탭해서 다시 로그인합니다. 커밋 안 한 작업은 기기에 보관됩니다.
