"""HTML pages -> JSON for the Figma plugin in plugin/.

usage: CHROME=/Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome python3 tools/figma-export/export.py [apple] [naverworks] [navercloud] [card-deck] [translator] [ask-ai]
needs: python3 -m http.server 8000 running at the repo root (same as tools/check_web.py)

Each site becomes tools/figma-export/out/<site>.json: one root per screen (the 17 deck pages, or apple's
nav + sections), every element as its own node, text with per-range fonts, images as base64 PNG.
"""
import base64, copy, hashlib, io, json, os, pathlib, sys, urllib.request
from PIL import Image
from playwright.sync_api import sync_playwright

HERE = pathlib.Path(__file__).resolve().parent
OUT = HERE / 'out'; OUT.mkdir(exist_ok=True)
BASE = os.environ.get('BASE', 'http://localhost:8000')
CHROME = os.environ.get('CHROME')
WALKER = (HERE / 'walker.js').read_text()

SITES = {
    'apple':      {'vw': 1440, 'vh': 900, 'roots': "[document.querySelector('header.sb'), ...document.querySelectorAll('main > *'), ...[...document.body.children].filter(e => !['MAIN','SCRIPT','STYLE','HEADER'].includes(e.tagName) && !e.classList.contains('wall'))]", 'layout': 'stack',
                   'wall': '.wall'},   # fixed blurred blobs seen behind every screen: copied into each frame as its first layer
    'naverworks': {'vw': 1600, 'vh': 900, 'roots': "[...document.querySelectorAll('.screen > .pg')]", 'layout': 'grid'},
    'navercloud': {'vw': 1600, 'vh': 900, 'roots': "[...document.querySelectorAll('.screen > .pg')]", 'layout': 'grid'},
    'card-deck': {'vw': 1600, 'vh': 900, 'roots': "[...document.querySelectorAll('.screen > .pg')]", 'layout': 'grid'},
    'translator': {'vw': 1600, 'vh': 900, 'roots': "[...document.querySelectorAll('.screen > .pg')]", 'layout': 'grid'},
    'ask-ai': {'vw': 1600, 'vh': 900, 'roots': "[...document.querySelectorAll('.screen > .pg')]", 'layout': 'grid'},
}
FREEZE_CSS = """
*, *::before, *::after { transition: none !important; animation: none !important; scroll-behavior: auto !important; }
::-webkit-scrollbar { display: none; }
html { scroll-snap-type: none !important; }
.rv, .reveal, .win__frame, .phones, .laptop-slot { opacity: 1 !important; transform: none !important; }
"""
REVEAL_JS = """
() => {
  const $$ = (s) => [...document.querySelectorAll(s)];
  $$('.rv, .win, #omtL').forEach(el => el.classList.add('is-in', 'is-open', 'is-visible'));
  $$('.reveal, .phones, .laptop-slot').forEach(x => x.classList.add('is-visible'));
  $$('.fx-text').forEach(x => x.classList.add('is-instant', 'is-on'));
  $$('.sp').forEach(x => x.classList.add('is-on'));
  const omt = document.querySelector('#omt'); if (omt) omt.classList.add('is-play');
  $$('img[loading=lazy]').forEach(i => i.loading = 'eager');
  $$('video').forEach(v => { try { v.pause(); } catch (e) {} });
  const r = document.documentElement.style; if (document.querySelector('.deck')) { r.setProperty('--s', 1); r.setProperty('--x', '0px'); r.setProperty('--sh', '900px'); }
}
"""
HIDE_JS = "e => { e.__hid = [...e.querySelectorAll('*')].map(d => [d, d.style.visibility]); e.__hid.forEach(([d]) => d.style.visibility = 'hidden'); e.__col = e.style.color; e.style.color = 'transparent'; }"
SHOW_JS = "e => { e.__hid.forEach(([d, v]) => d.style.visibility = v); e.style.color = e.__col; }"
RECT_JS = 'e => { const r = e.getBoundingClientRect(); return [r.width, r.height, e.id, e.getAttribute("aria-label"), e.className, scrollY + r.top, r.top] }'


def fetch(url):
    with urllib.request.urlopen(url, timeout=20) as r:
        return r.read(), r.headers.get('Content-Type', '')


def to_png(data, ctype, url):
    if url.lower().endswith('.svg') or 'svg' in ctype:
        return {'kind': 'svg', 'data': data.decode('utf-8', 'replace')}
    im = Image.open(io.BytesIO(data))
    if im.format in ('PNG', 'JPEG'):
        return {'kind': 'bin', 'data': base64.b64encode(data).decode()}
    buf = io.BytesIO(); im.convert('RGBA').save(buf, 'PNG', optimize=True)
    return {'kind': 'bin', 'data': base64.b64encode(buf.getvalue()).decode()}


def count(n):
    return 1 + sum(count(c) for c in n.get('children', []))


def attach_raster(node, k, key):
    if node.get('raster') == k:
        node['fills'] = node.get('fills', []) + [{'type': 'IMAGE', 'src': key, 'scaleMode': 'FILL'}]
        node.pop('raster', None)
        return True
    return any(attach_raster(c, k, key) for c in node.get('children', []))


def export(site, p):
    cfg = SITES[site]
    b = p.chromium.launch(executable_path=CHROME) if CHROME else p.chromium.launch()
    pg = b.new_page(viewport={'width': cfg['vw'], 'height': cfg['vh']}, device_scale_factor=1)
    pg.goto(f'{BASE}/{site}/', wait_until='load')
    pg.add_style_tag(content=FREEZE_CSS)
    pg.evaluate(REVEAL_JS)
    total = pg.evaluate('document.documentElement.scrollHeight')
    for y in range(0, total, cfg['vh']):
        pg.evaluate(f'scrollTo(0,{y})'); pg.wait_for_timeout(120)
    pg.evaluate('scrollTo(0,0)')
    pg.evaluate('document.fonts.ready'); pg.wait_for_timeout(3600)   # apple re-fits its windows up to 3 s after load
    pg.evaluate(REVEAL_JS)
    pg.wait_for_function("[...document.images].every(i => i.complete)")
    pg.evaluate(WALKER)
    roots = pg.evaluate_handle(cfg['roots'])
    n = pg.evaluate('r => r.filter(Boolean).length', roots)
    out = {'site': site, 'viewport': [cfg['vw'], cfg['vh']], 'layout': cfg['layout'], 'fonts': set(), 'images': {}, 'roots': [], 'warn': {}}
    img_urls = set()
    for i in range(n):
        root = pg.evaluate_handle(f'r => r.filter(Boolean)[{i}]', roots)
        rect = pg.evaluate(RECT_JS, root)
        if rect[0] < 1 or rect[1] < 1:
            continue
        res = pg.evaluate('e => window.__walk(e)', root)
        tree = res['tree']
        label = rect[2] or rect[3] or (rect[4] or '').split(' ')[0]
        tree['name'] = f'{len(out["roots"]) + 1:02d} {label}'.strip()
        tree['docY'] = rect[6] if tree.get('fixed') else rect[5]   # fixed elements (nav, background wall) sit where they are seen at the top
        for k in range(res['rasterCount']):   # patterned / unparsable backgrounds: screenshot the box with its contents hidden
            el = pg.evaluate_handle(f'window.__rasterEl({k})')
            pg.evaluate(HIDE_JS, el)
            data = el.screenshot(type='png')
            pg.evaluate(SHOW_JS, el)
            key = 'raster:' + hashlib.sha1(data).hexdigest()[:12]
            out['images'][key] = {'kind': 'bin', 'data': base64.b64encode(data).decode()}
            attach_raster(tree, k, key)
        out['fonts'].update(res['fonts']); img_urls.update(res['images'])
        for key, durl in res.get('dataImages', {}).items():   # canvases, as drawn
            out['images'][key] = {'kind': 'bin', 'data': durl.split(',', 1)[1]}
        for k2, v in res['warn'].items():
            out['warn'][k2] = out['warn'].get(k2, 0) + v
        out['roots'].append(tree)
        print(f'  {tree["name"]}: {count(tree)} nodes, rasters {res["rasterCount"]}', flush=True)
    # stacking: fixed backgrounds (z-index < 0) first so they end up behind, fixed bars (nav) last so they end up on top
    out['roots'].sort(key=lambda r: (0 if r.get('fixed') and r.get('z', 0) < 0 else 2 if r.get('fixed') else 1))
    for i, r in enumerate(out['roots']): r['name'] = f'{i + 1:02d} ' + r['name'].split(' ', 1)[1]
    for url in sorted(img_urls):
        try:
            data, ctype = fetch(url)
        except Exception as e:
            print('  image failed', url, e); continue
        out['images'][url] = to_png(data, ctype, url)
    if cfg.get('wall'):   # the fixed background wall, as seen with the screen at the top of the viewport, inside every frame
        wall = pg.evaluate_handle(f"document.querySelector('{cfg['wall']}')")
        res = pg.evaluate('e => window.__walk(e)', wall)
        wtree = res['tree']; wtree['name'] = 'background ' + wtree['name']; wtree['fills'] = []; wtree['clip'] = True
        out['fonts'].update(res['fonts']); img_urls.update(res['images'])
        for k2, v in res['warn'].items(): out['warn'][k2] = out['warn'].get(k2, 0) + v
        opaque = lambda r: any(f['type'] == 'IMAGE' or (f['type'] == 'SOLID' and f['color']['a'] >= 0.99) for f in r.get('fills', []))
        for r in out['roots']:
            if not r.get('fixed') and not (opaque(r) and not r.get('bgInherited')):   # a screen with its own solid background (the black One more thing) hides the wall; the page's background sits under it
                r['children'].insert(0, copy.deepcopy(wtree))
    out['fonts'] = sorted(out['fonts'])
    b.close()
    path = OUT / f'{site}.json'
    path.write_text(json.dumps(out, ensure_ascii=False))
    print(f'{site}: {len(out["roots"])} roots, {sum(count(r) for r in out["roots"])} nodes, {len(out["images"])} images, {path.stat().st_size // 1024} KB')
    if out['warn']:
        print('  warnings:', json.dumps(out['warn'], ensure_ascii=False)[:1500])


if __name__ == '__main__':
    sites = sys.argv[1:] or list(SITES)
    with sync_playwright() as p:
        for s in sites:
            export(s, p)
