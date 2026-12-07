# 조수안 Portfolio (2022 - 2026)

보이는 문제가 아닌, 진짜 원인을 짚는 조수안입니다.

**Live:** https://suannecho.github.io/portfolio/

정적 HTML/CSS/JS로 만든 인터랙티브 포트폴리오입니다. 별도 빌드 없이 GitHub Pages로 배포됩니다.

## 배포 설정 (최초 1회)

GitHub 저장소 **Settings → Pages → Build and deployment → Source** 를 **GitHub Actions** 로 선택하면,
이후 push마다 `.github/workflows/pages.yml` 이 자동으로 배포합니다.
(처음 한 번은 Actions 탭에서 실패한 워크플로를 **Re-run** 하거나, 아무 커밋이나 push하면 됩니다.)

## 구조

```
index.html            # 페이지 본문 (About · Project 01/02/03 · Contact)
assets/style.css      # 스타일 (다크 테마 + 민트/그린 포인트)
assets/main.js        # 인터랙션 (스크롤 리빌, 카운터, 필터, 라이트박스 등)
assets/img/           # 목업·아이콘 이미지 (WebP)
assets/portfolio.pdf  # 원본 PDF
naverworks/           # 네이버웍스 버전 (결재 문서 컨셉, 18쪽 · 데스크톱은 한 쪽이 한 화면, 폰·태블릿은 세로로 흐름)
navercloud/           # 네이버클라우드 버전 (상품 소개 페이지 컨셉, 18쪽 · 같은 구성)
navercloud-v1/        # 이전 네이버클라우드 사이트 (보존용)
card-deck/            # 조수안 덱 버전 (케이스 10장 = 카드, 역량 = 무늬 컨셉, 18쪽)
translator/           # 걱정 번역기 버전 (고객의 걱정 → 메시지 번역 컨셉, 18쪽)
ask-ai/               # AI에게 묻기 버전 (AI에게 조수안에 대해 묻는 대화 컨셉, 18쪽)
.github/workflows/    # GitHub Pages 자동 배포
DESIGN.md             # 디자인 시스템 문서 (색·타이포·컴포넌트·모션 규칙)
```

## 로컬에서 보기

```
python3 -m http.server 8000
# http://localhost:8000
```

## 수정하기

- 문구/내용: `index.html`
- 색상/레이아웃: `assets/style.css` 상단 `:root` 변수
- 이미지 교체: `assets/img/` 안의 파일을 같은 이름으로 덮어쓰기
