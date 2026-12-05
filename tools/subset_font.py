"""페이지에 실제로 쓰인 글자만 남겨 Pretendard 서브셋 폰트를 다시 만든다. (폴더마다 따로)

문구를 고치거나 새 글자가 들어가면 그 폴더에 대해 반드시 다시 실행할 것.
안 하면 새 글자만 다른 폰트로 보이고, PDF에도 다른 폰트가 섞여 들어간다.

준비:  pip install fonttools brotli
원본:  PretendardVariable.ttf
       - https://github.com/orioncactus/pretendard 릴리스, 또는
       - npm pack pretendard 후 package/dist/public/variable/PretendardVariable.ttf
실행:  python3 tools/subset_font.py <PretendardVariable.ttf 경로> [폴더 ...]
       폴더를 안 주면 apple 하나만 (예전과 같은 동작)
예:    python3 tools/subset_font.py ~/Downloads/PretendardVariable.ttf naverworks navercloud
"""
import sys, pathlib
from fontTools import subset

root = pathlib.Path(__file__).resolve().parent.parent
ttf = sys.argv[1]
for name in sys.argv[2:] or ['apple']:
    d = root / name
    chars = set()
    for p in (d / 'index.html', d / 'assets' / 'style.css'):
        chars |= set(p.read_text(encoding='utf-8'))
    chars |= {chr(c) for c in range(32, 127)}
    chars |= set('—–·‘’“”…→↗‹›×÷−')
    text = ''.join(sorted(c for c in chars if c.isprintable()))
    tmp = root / 'tools' / '.chars.txt'
    tmp.write_text(text, encoding='utf-8')
    out = d / 'assets' / 'fonts' / 'pretendard-sub.woff2'
    out.parent.mkdir(parents=True, exist_ok=True)
    subset.main([ttf, f'--text-file={tmp}', '--flavor=woff2', '--layout-features=*', f'--output-file={out}'])
    tmp.unlink()
    print(f'ok · {name}: {len(text)} chars → {out.relative_to(root)} ({out.stat().st_size:,} bytes)')
