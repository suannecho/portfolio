// Runs plugin/code.js against the exported JSON with a stand-in figma API: catches thrown errors and
// counts what would be created. Not a rendering test.
const fs = require('fs'), path = require('path');
const counts = {}; const errors = [];
class Node { async loadAsync() {} constructor(type) { this.type = type; this.children = []; this.x = 0; this.y = 0; this.width = 0; this.height = 0; counts[type] = (counts[type] || 0) + 1; this._chars = ''; }
  appendChild(c) { this.children.push(c); c.parent = this; }
  resize(w, h) { if (!(w > 0 && h > 0)) throw new Error('resize ' + w + 'x' + h); this.width = w; this.height = h; }
  set characters(v) { if (!this._font) throw new Error('characters before fontName'); this._chars = v; } get characters() { return this._chars; }
  set fontName(v) { if (!loaded.has(v.family + '|' + v.style)) throw new Error('font not loaded ' + v.family + ' ' + v.style); this._font = v; } get fontName() { return this._font; }
  setRangeFontName(a, b, f) { if (!loaded.has(f.family + '|' + f.style)) throw new Error('range font not loaded'); if (a < 0 || b > this._chars.length) throw new Error('range ' + a + '-' + b + ' of ' + this._chars.length); }
  setRangeFontSize(a, b, s) { if (!(s > 0)) throw new Error('font size ' + s); } setRangeFills() {} setRangeTextDecoration(a, b, d) { if (!['NONE', 'UNDERLINE', 'STRIKETHROUGH'].includes(d)) throw new Error('deco ' + d); } setRangeLetterSpacing() {}
  set fills(v) { for (const p of v) { if (p.type === 'SOLID' && !(p.color && p.color.r <= 1)) throw new Error('bad solid'); if (p.type.startsWith('GRADIENT')) { if (!p.gradientTransform || p.gradientTransform.length !== 2) throw new Error('bad transform'); for (const s of p.gradientStops) if (!(s.position >= 0 && s.position <= 1)) throw new Error('stop ' + s.position); } } this._fills = v; } get fills() { return this._fills || []; }
}
const loaded = new Set(['Pretendard|Thin', 'Pretendard|ExtraLight', 'Pretendard|Light', 'Pretendard|Regular', 'Pretendard|Medium', 'Pretendard|SemiBold', 'Pretendard|Bold', 'Pretendard|ExtraBold', 'Pretendard|Black', 'Inter|Regular', 'Inter|Bold']);
const INSTALLED = new Set(loaded);
let uiHandler = null; const pages = [new Node('PAGE')]; pages[0].name = 'Page 1';
global.figma = {
  showUI() {}, ui: { postMessage(m) { if (m.type === 'log' && /오류|실패|대체/.test(m.text)) console.log(m.text); if (m.type === 'done' && global.__done) global.__done(); }, set onmessage(h) { uiHandler = h; } },
  createFrame: () => Object.assign(new Node('FRAME'), { strokeTopWeight: 0 }), createRectangle: () => Object.assign(new Node('RECTANGLE'), { strokeTopWeight: 0 }), createText: () => new Node('TEXT'),
  createNodeFromSvg(svg) { if (!/^<svg/.test(svg.trim())) throw new Error('not svg'); return new Node('SVG'); },
  createImage(bytes) { if (!(bytes instanceof Uint8Array) || bytes.length < 8) throw new Error('bad image bytes'); if (bytes[0] !== 0x89 && bytes[0] !== 0xFF && bytes[0] !== 0x47) throw new Error('not png/jpg/gif'); return { hash: 'h' + bytes.length }; },
  createPage() { if (pages.length >= 2) throw new Error('page limit'); const p = new Node('PAGE'); pages.push(p); return p; }, async setCurrentPageAsync(p) { global.figma.currentPage = p; },
  createSection: () => Object.assign(new Node('SECTION'), { resizeWithoutConstraints(w, h) { this.width = w; this.height = h; } }), get root() { return { children: pages }; },
  async loadFontAsync(f) { if (!INSTALLED.has(f.family + '|' + f.style)) throw new Error('font missing'); },
  viewport: { scrollAndZoomIntoView() {} },
};
global.__html__ = '';
new Function(fs.readFileSync(path.join(__dirname, '..', 'plugin', 'code.js'), 'utf8'))();
(async () => {
  for (const site of process.argv.slice(2)) {
    const data = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'out', site + '.json'), 'utf8'));
    for (const k in data.images) { const im = data.images[k]; data.images[k] = im.kind === 'svg' ? { kind: 'svg', text: im.data } : { kind: 'bin', bytes: new Uint8Array(Buffer.from(im.data, 'base64')) }; }
    for (const k in counts) delete counts[k];
    const done = new Promise(r => { global.__done = r; });
    await uiHandler({ type: 'build', data }); await done;
    console.log(site, JSON.stringify(counts), 'roots on page:', pages[pages.length - 1].children.length);
  }
})();
