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
| 인라인 형광/밑줄 상자 (`u` 배경 등) | 글자 뒤의 highlight 사각형. `background-size`로 그린 밑줄 막대(`.insight u`)는 그 크기·자리의 사각형 |
| 줄바꿈·줄 간격 | Chrome이 그린 그대로: 글자마다 위치를 읽어 줄이 바뀌는 곳에 개행을 넣고(자동 폭), 줄 간격은 실측한 줄 간격 |
| 인라인 요소의 `margin`·`padding`·`border-left` (`.ab__l i`, `.case__cat i`) | 앞 글자의 자간으로 그 폭만큼 띄우고, 테두리는 highlight 사각형 |
| 색 있는 취소선 (`text-decoration-color`) | 글자 위에 그 색의 가는 사각형 (Figma API는 밑줄에만 색을 준다) |
| `<img>` · `<video>` 포스터 · canvas | 이미지 채우기 사각형 (contain → FIT, 나머지 FILL), 둥근 모서리 유지 |
| 인라인 `<svg>`, 테두리로 그린 삼각형(화살표) | Vector |
| `linear/radial-gradient` 배경 | Figma gradient (각도·중심·반경 환산) |
| 무늬 배경(`background-size` 반복, repeating-gradient) | 그 요소만 스크린샷해 이미지 채우기 |
| `::before/::after` (절대 위치, 목록 번호·체크 원, `◆` 글머리, 회전한 ✓ 체크) | 프레임/텍스트로 복원, `transform`의 회전·배율 유지 |
| `transform: rotate/scale` | 회전·배율 반영 (글자 크기도 배율 적용). 회전한 요소 안의 글자·SVG·pseudo·자식은 회전을 잠시 빼고(변환 체인의 scale·translate만 남김) 바로 선 상태에서 재어 회전 전 상자 기준으로 두고, 플러그인이 부모 프레임 안에서 자기 각도만큼만 돌려 둠 (도장·확인 원·지도 핀·뒤집힌 카드 인덱스·부채꼴 카드·기울인 조커 목록) |
| `filter: blur` | Layer blur |

한계 (알고 쓰면 됨)
- 오토 레이아웃은 넣지 않는다. 모두 절대 위치라 글자를 늘려도 옆 요소가 밀리지 않는다.
- 폰·태블릿 레이아웃은 제외, 데스크톱만.
- 줄바꿈과 글자 자리는 Chrome 그대로지만 글자 폭은 Figma가 다시 재므로 한 줄의 끝이 1px 안팎 다를 수 있고, 글자 외곽선은 Figma 쪽이 조금 가늘게 보인다(안티앨리어싱 차이). 브라우저 캡처와의 픽셀 불일치는 프레임당 0.5-3%로, 전부 이 두 가지다.
- 겹쳐 놓고 번갈아 보여 주는 요소(apple 인사말 4개 국어)는 네 글자 레이어가 모두 들어가고 보이지 않는 것은 opacity 0이다.
- 스크롤에 따라 움직이는 것(캐러셀 다음 장면, 콘티 애니메이션)은 첫 장면만 들어간다.
- `.ai` 아이콘처럼 pseudo-element에 그라데이션을 쓴 작은 장식은 채우기 없이 들어간다.

## 점검

**검사용 PNG 내보내기** 버튼은 모든 페이지의 최상위 프레임을 1배 PNG로 뽑는다. `http://localhost:8765/save?name=…` 로 POST를 받는 서버가 떠 있으면 거기로 보내고(파일마다 저장 대화상자가 뜨지 않는다), 없으면 하나씩 내려받는다. 브라우저 캡처와 나란히 놓고 차이를 찾는 용도.


```bash
node tools/figma-export/test/mock.js apple naverworks navercloud
```

피그마 API를 흉내 낸 환경에서 code.js를 끝까지 돌려 예외가 없는지, 만들어질 레이어 수를 본다. 그림은 확인하지 않는다.
