# HTML → Figma (apple · naverworks · navercloud)

세 페이지를 피그마 레이어로 옮기는 도구. 스크린샷이 아니라 요소 하나하나가 프레임·텍스트·이미지·벡터 레이어로
들어가고, 레이어 이름은 HTML의 태그·id·클래스(`div.result`, `strong.result__n`, `h3.case__title`)를 그대로 쓴다.

```
tools/figma-export/
  walker.js     브라우저 안에서 DOM을 훑어 레이어 트리(JSON)로 바꾸는 스크립트
  export.py     Playwright로 세 페이지를 열어 walker를 돌리고 out/<site>.json 을 쓴다
  plugin/       피그마 플러그인 (manifest.json · code.js · ui.html) - JSON을 읽어 레이어를 만든다
  test/mock.js  피그마 API 흉내로 code.js를 끝까지 돌려 보는 점검용
  out/          결과 JSON (이미지가 base64로 들어 있어 10MB 넘음, git에는 안 올림)
```

## 1. JSON 뽑기

```bash
python3 -m http.server 8000
```

```bash
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" python3 tools/figma-export/export.py apple naverworks navercloud
```

- 데스크톱 기준: naverworks·navercloud는 1600×900 한 쪽 = 프레임 하나(17개), apple은 1440 폭 섹션마다 프레임 하나(19개, 페이지처럼 세로로 쌓임).
- reveal·창 열림 상태를 모두 펼친 뒤 뽑고, 애니메이션은 멈춘다. 캐러셀 폰은 canvas에 그려진 그 장면이 들어간다.
- 페이지 문구를 고쳤으면 다시 뽑기만 하면 된다.

## 2. 피그마에서 만들기

1. Figma 데스크톱 앱에서 파일을 연다 (새 Design 파일이면 된다).
2. 메뉴 **Plugins → Development → Import plugin from manifest…** 에서 `tools/figma-export/plugin/manifest.json` 선택. (한 번만)
3. **Plugins → Development → Portfolio HTML → Figma** 실행 → **파일 선택** 에서 `out/` 의 JSON을 고른다 (여러 개 한 번에 가능).
4. 사이트마다 페이지(`apple`, `naverworks`, `navercloud`)가 생긴다. Starter 플랜은 파일당 3쪽까지라, 자리가 없으면 비어 있는 페이지를 쓰고 그마저 없으면 현재 페이지에 섹션으로 넣는다. 같은 이름의 페이지가 이미 있으면 그 아래에 이어서 넣고, **같은 이름의 페이지가 있으면 비우고 새로 만들기**를 켜면 그 페이지를 비운 뒤 다시 만든다.

배경: 화면 뒤에 깔리는 흐린 색 덩어리(apple의 `.wall`, 덱의 `.screen` 그라데이션)는 프레임마다 맨 아래 레이어로 들어간다.

글꼴: 이 Mac에는 Pretendard 9종(OTF)이 설치돼 있어 글자 레이어가 그대로 Pretendard로 잡힌다. 없는 환경이면 Inter로 대체되고 로그에 표시된다.

## 무엇이 어떻게 옮겨지나

| HTML/CSS | Figma |
|---|---|
| 블록 요소 (배경·테두리·그림자·overflow) | Frame (fill · stroke · effect · clip content), 모서리 반경 4개 각각 |
| 글자 (한 요소의 인라인 텍스트 전체) | Text 레이어 하나, `<b>` `<u>` `<em>` 는 글자 범위별 굵기·색·밑줄, `background-clip: text` 그라데이션은 글자 채우기 |
| 인라인 형광/밑줄 상자 (`u` 배경 등) | 글자 뒤의 highlight 사각형 |
| `<img>` · `<video>` 포스터 · canvas | 이미지 채우기 사각형 (contain → FIT, 나머지 FILL), 둥근 모서리 유지 |
| 인라인 `<svg>`, 테두리로 그린 삼각형(화살표) | Vector |
| `linear/radial-gradient` 배경 | Figma gradient (각도·중심·반경 환산) |
| 무늬 배경(`background-size` 반복, repeating-gradient) | 그 요소만 스크린샷해 이미지 채우기 |
| `::before/::after` (절대 위치, 목록 번호·체크 원, `◆` 글머리) | 프레임/텍스트로 복원 |
| `transform: rotate/scale` | 회전·배율 반영 (글자 크기도 배율 적용) |
| `filter: blur` | Layer blur |

한계 (알고 쓰면 됨)
- 오토 레이아웃은 넣지 않는다. 모두 절대 위치라 글자를 늘려도 옆 요소가 밀리지 않는다.
- 폰·태블릿 레이아웃은 제외, 데스크톱만.
- 글자 측정이 Chrome과 조금 달라 한 줄짜리 글자는 자동 폭으로, 여러 줄은 폭을 2% 넉넉하게 잡는다. 줄바꿈이 드물게 달라질 수 있다.
- 겹쳐 놓고 번갈아 보여 주는 요소(apple 인사말 4개 국어)는 네 글자 레이어가 모두 들어가고 보이지 않는 것은 opacity 0이다.
- 스크롤에 따라 움직이는 것(캐러셀 다음 장면, 콘티 애니메이션)은 첫 장면만 들어간다.
- `.ai` 아이콘처럼 pseudo-element에 그라데이션을 쓴 작은 장식은 채우기 없이 들어간다.

## 점검

**검사용 PNG 내보내기** 버튼은 모든 페이지의 최상위 프레임을 1배 PNG로 뽑는다. `http://localhost:8765/save?name=…` 로 POST를 받는 서버가 떠 있으면 거기로 보내고(파일마다 저장 대화상자가 뜨지 않는다), 없으면 하나씩 내려받는다. 브라우저 캡처와 나란히 놓고 차이를 찾는 용도.


```bash
node tools/figma-export/test/mock.js apple naverworks navercloud
```

피그마 API를 흉내 낸 환경에서 code.js를 끝까지 돌려 예외가 없는지, 만들어질 레이어 수를 본다. 그림은 확인하지 않는다.
