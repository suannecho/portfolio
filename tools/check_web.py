"""웹 페이지 자동 점검 + 비교용 캡처. 마지막 줄이 ALL OK여야 한다.

usage: python3 -m http.server 8000   (저장소 루트에서, 다른 터미널)
       python3 tools/check_web.py naverworks navercloud
준비:  pip install playwright fonttools brotli && python3 -m playwright install chromium

보는 것 (폴더마다)
 데스크톱 1280×720 · 1440×900 · 1920×1080
   - 쪽이 18개이고(.screen > section.pg), 쪽마다 .screen이 정확히 한 화면 크기(창 폭 × 창 높이)인지
   - 가로 스크롤이 생기지 않는지
   - 쪽마다 화면 캡처 → shots/<폴더>/<폭>/NN.png  (reference PDF와 나란히 비교할 것)
 모바일·태블릿 390×844 · 768×1024
   - 가로 스크롤이 생기지 않는지 (가장 흔한 실수)
   - 읽으라고 둔 글자(CSS 글자 크기 15px 이상)가 화면에서 13px보다 작게 줄어 그려지지 않는지
     (목업 속 UI처럼 원래 작게 디자인한 글자는 세지 않는다)
   - 전체 페이지 캡처 → shots/<폴더>/<폭>/full.png
 공통
   - JS 오류 없음, 깨진 이미지 없음
   - 페이지 안 링크(#id)의 목적지가 전부 존재
   - 폰트: Pretendard 서브셋이 로드되고, 페이지 글자가 전부 서브셋 안에 있는지
   - '제페토' 없음 (항상 '네이버제트')
"""
import asyncio, html as H, os, pathlib, re, sys
from playwright.async_api import async_playwright
from fontTools.ttLib import TTFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
BASE = os.environ.get('BASE', 'http://localhost:8000')
DESK = [(1280, 720), (1440, 900), (1920, 1080)]
MOBILE = [(390, 844), (768, 1024)]
fails = []
def check(ok, msg):
    print(('ok   ' if ok else 'FAIL ') + msg)
    if not ok: fails.append(msg)


async def run(folder):
    src = (ROOT / folder / 'index.html').read_text(encoding='utf-8')
    cmap = TTFont(str(ROOT / folder / 'assets/fonts/pretendard-sub.woff2')).getBestCmap()
    text = H.unescape(re.sub(r'<[^>]+>', ' ', re.sub(r'<script.*?</script>|<style.*?</style>', '', src, flags=re.S)))
    NOT_IN_PRETENDARD = set('✦')   # Pretendard has no glyph for these at all (so no subset can): the system symbol font draws them, as on the apple page
    miss = ''.join(sorted({c for c in text if not c.isspace() and ord(c) not in cmap and c not in NOT_IN_PRETENDARD}))
    check(not miss, f'{folder}: 폰트 서브셋에 없는 글자 ' + (repr(miss) if miss else '없음'))
    check('제페토' not in src, f"{folder}: '제페토' 없음")
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get('CHROME') or None)
        for vw, vh in DESK + MOBILE:
            pg = await b.new_page(viewport={'width': vw, 'height': vh})
            errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto(f'{BASE}/{folder}/', wait_until='networkidle')
            await pg.evaluate('document.fonts.ready'); await pg.wait_for_timeout(1500)
            tag = f'{folder} {vw}×{vh}'
            info = await pg.evaluate('''() => ({
              sw: document.scrollingElement.scrollWidth,
              pages: [...document.querySelectorAll('.screen')].filter(s => s.querySelector(':scope > section.pg')).map(s => { const r = s.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }),
              broken: [...document.images].filter(i => i.complete && i.naturalWidth === 0).map(i => i.getAttribute('src')),
              dead: [...document.querySelectorAll('a[href^="#"]')].map(a => a.getAttribute('href')).filter(h => h.length > 1 && !document.getElementById(h.slice(1))),
              font: document.fonts.check('16px "Pretendard Variable"') && [...document.fonts].some(f => f.family.includes('Pretendard') && f.status === 'loaded'),
              tiny: [...document.querySelectorAll('p, li, dd, dt, td, th, span, a, b, i, em, strong, h1, h2, h3, h4')].filter(e => {
                  if (!e.childNodes.length || ![...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) return false;
                  const r = e.getBoundingClientRect(); if (!r.width || !r.height) return false;
                  let s = 1, x = e; while (x && x !== document.documentElement) { const t = getComputedStyle(x).transform; if (t && t !== 'none') { const m = new DOMMatrix(t); s *= Math.hypot(m.a, m.b); } x = x.parentElement; }
                  const f = parseFloat(getComputedStyle(e).fontSize); return f >= 15 && f * s < 13; }).length,
            })''')
            check(info['sw'] <= vw + 1, f'{tag}: 가로 스크롤 없음 (문서 폭 {info["sw"]})')
            check(not info['broken'], f'{tag}: 깨진 이미지 ' + (str(info['broken'][:5]) if info['broken'] else '없음'))
            check(not info['dead'], f'{tag}: 목적지 없는 #링크 ' + (str(sorted(set(info['dead']))) if info['dead'] else '없음'))
            check(info['font'], f'{tag}: Pretendard 로드됨')
            check(not errs, f'{tag}: JS 오류 ' + (' | '.join(errs)[:300] if errs else '없음'))
            out = ROOT / 'shots' / folder / str(vw); out.mkdir(parents=True, exist_ok=True)
            if (vw, vh) in DESK:
                n = len(info['pages'])
                odd = [i + 1 for i, (w, h) in enumerate(info['pages']) if abs(w - vw) > 1 or abs(h - vh) > 1]
                check(n == 18 and not odd, f'{tag}: 18쪽이 전부 한 화면 크기 (쪽 {n}개' + (f', 크기 다른 쪽 {odd}' if odd else '') + ')')
                for i in range(n):
                    await pg.evaluate(f'document.querySelectorAll(".screen")[{i}].scrollIntoView({{block: "start"}})')
                    await pg.wait_for_timeout(250)
                    await pg.screenshot(path=str(out / f'{i + 1:02d}.png'))
            else:
                check(info['tiny'] <= 3, f'{tag}: 13px보다 작게 줄어든 본문 글자 요소 {info["tiny"]}개')
                await pg.screenshot(path=str(out / 'full.png'), full_page=True)
            await pg.close()
        await b.close()


for f in sys.argv[1:] or ['naverworks', 'navercloud']:
    asyncio.run(run(f))
print('ALL OK' if not fails else f'{len(fails)} FAIL')
sys.exit(1 if fails else 0)
