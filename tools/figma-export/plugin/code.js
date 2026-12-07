/* Portfolio HTML → Figma: rebuilds the JSON written by ../export.py as real Figma layers.
   One page per site, one top-level frame per screen, every element its own frame / text / image / vector. */
figma.showUI(__html__, { width: 380, height: 420 });
const say = (text) => figma.ui.postMessage({ type: 'log', text });
const GAP = 120;

const fontCache = {};
async function font(f) {
  const key = f.family + '|' + f.style;
  if (fontCache[key]) return fontCache[key];
  const tries = [{ family: f.family, style: f.style }, { family: 'Pretendard', style: f.style }, { family: 'Inter', style: f.style }, { family: 'Pretendard', style: 'Regular' }, { family: 'Inter', style: 'Regular' }];
  for (const t of tries) {
    try { await figma.loadFontAsync(t); fontCache[key] = t; if (t.family !== f.family || t.style !== f.style) say(`  폰트 대체: ${key} → ${t.family} ${t.style}`); return t; } catch (e) { /* next */ }
  }
  throw new Error('no font for ' + key);
}

let images = {}; const imgCache = {};
function imageHash(key) {
  if (imgCache[key]) return imgCache[key];
  const im = images[key]; if (!im || im.kind !== 'bin') return null;
  try { imgCache[key] = figma.createImage(im.bytes).hash; } catch (e) { say('  이미지 실패: ' + key.slice(-40) + ' ' + e.message); imgCache[key] = null; }
  return imgCache[key];
}
const rgb = (c) => ({ r: c.r, g: c.g, b: c.b });
function paint(p) {
  if (p.type === 'SOLID') return { type: 'SOLID', color: rgb(p.color), opacity: p.color.a };
  if (p.type === 'IMAGE') { const h = imageHash(p.src); return h ? { type: 'IMAGE', scaleMode: p.scaleMode || 'FILL', imageHash: h } : null; }
  if (p.type === 'GRADIENT_LINEAR' || p.type === 'GRADIENT_RADIAL') {
    return { type: p.type, gradientStops: p.gradientStops.map(s => ({ position: s.position, color: { r: s.color.r, g: s.color.g, b: s.color.b, a: s.color.a } })), gradientTransform: p.gradientTransform };
  }
  return null;
}
function fills(node, list) { node.fills = (list || []).map(paint).filter(Boolean); }
function strokes(node, n) {
  if (n.stroke) {
    node.strokes = [{ type: 'SOLID', color: rgb(n.stroke.c), opacity: n.stroke.c.a }]; node.strokeWeight = n.stroke.w; node.strokeAlign = n.stroke.align || 'INSIDE';
    if (n.stroke.dash) node.dashPattern = [n.stroke.w * 3, n.stroke.w * 2];
  } else if (n.sides) {
    const s = n.sides; const first = s.top || s.right || s.bottom || s.left;
    node.strokes = [{ type: 'SOLID', color: rgb(first.c), opacity: first.c.a }]; node.strokeAlign = 'INSIDE';
    if ('strokeTopWeight' in node) { node.strokeTopWeight = s.top ? s.top.w : 0; node.strokeRightWeight = s.right ? s.right.w : 0; node.strokeBottomWeight = s.bottom ? s.bottom.w : 0; node.strokeLeftWeight = s.left ? s.left.w : 0; }
    else node.strokeWeight = first.w;
  }
}
function radius(node, r) { if (!r) return; node.topLeftRadius = r[0]; node.topRightRadius = r[1]; node.bottomRightRadius = r[2]; node.bottomLeftRadius = r[3]; }
function effects(node, list) {
  if (!list || !list.length) return;
  node.effects = list.map(s => s.type === 'LAYER_BLUR' ? { type: 'LAYER_BLUR', radius: s.blur, visible: true } : { type: s.inset ? 'INNER_SHADOW' : 'DROP_SHADOW', color: { r: s.color.r, g: s.color.g, b: s.color.b, a: s.color.a }, offset: { x: s.x, y: s.y }, radius: s.blur, spread: s.spread || 0, visible: true, blendMode: 'NORMAL' });
}
// Geometry contract (walker.js): a node with `rot` is rotated in the page (cumulative CSS angle, clockwise) and
// gives its true centre cx,cy and unrotated size w,h; a node without `rot` is drawn as its parent sees it, in the
// parent's own (unrotated) space. P is the parent's geometry: rot, true centre cx,cy, size w,h and ux,uy = the
// top-left of its unrotated space. Children are therefore localised here, so a child of a tilted stamp or pin keeps
// only its own extra tilt instead of the parent's rotation applied twice.
function geom(n, P) {
  const w = Math.max(0.01, n.w), h = Math.max(0.01, n.h);
  if (n.rot) return { rot: n.rot, cx: n.cx, cy: n.cy, w, h, ux: n.ux != null ? n.ux : n.cx - w / 2, uy: n.uy != null ? n.uy : n.cy - h / 2 };
  const th = (P.rot || 0) * Math.PI / 180, c = Math.cos(th), s = Math.sin(th);
  const du = n.x + w / 2 - (P.ux + P.w / 2), dv = n.y + h / 2 - (P.uy + P.h / 2);
  return { rot: P.rot || 0, cx: P.cx + du * c - dv * s, cy: P.cy + du * s + dv * c, w, h, ux: n.x, uy: n.y };
}
function place(node, n, P, keepSize) {
  const g = geom(n, P);
  if (!keepSize && (node.type !== 'TEXT' || !n.nowrap)) { try { node.resize(g.w, g.h); } catch (e) { /* svg frames keep their size */ } }
  if (!n.rot) { node.x = g.ux - P.ux; node.y = g.uy - P.uy; return; }
  const aw = node.width > 0 ? node.width : g.w, ah = node.height > 0 ? node.height : g.h; // auto-sized text: centre the real box
  const tp = (P.rot || 0) * Math.PI / 180, cp = Math.cos(tp), sp = Math.sin(tp);
  const dx = g.cx - P.cx, dy = g.cy - P.cy;
  const lx = cp * dx + sp * dy + P.w / 2, ly = -sp * dx + cp * dy + P.h / 2; // centre in the parent's local space
  const lrot = g.rot - (P.rot || 0);
  if (Math.abs(lrot) < 0.01) { node.x = lx - aw / 2; node.y = ly - ah / 2; return; }
  const r = -lrot * Math.PI / 180, c = Math.cos(r), s = Math.sin(r); // CSS rotates clockwise; Figma's relativeTransform rotates about the node's own top-left
  node.relativeTransform = [[c, s, lx - (c * aw / 2 + s * ah / 2)], [-s, c, ly - (-s * aw / 2 + c * ah / 2)]];
}

async function build(n, parent, P) {
  let node = null;
  if (n.type === 'frame' || n.type === 'rect') {
    node = n.type === 'frame' ? figma.createFrame() : figma.createRectangle();
    parent.appendChild(node); node.name = n.name;
    if (n.type === 'frame') node.clipsContent = !!n.clip;
    fills(node, n.fills); strokes(node, n); radius(node, n.radius); effects(node, n.effects);
    node.opacity = n.opacity == null ? 1 : n.opacity;
    place(node, n, P);
    if (n.children && n.children.length) { const G = geom(n, P); for (const c of n.children) await build(c, node, G); }
  } else if (n.type === 'image') {
    const im = images[n.src];
    if (im && im.kind === 'svg') { node = svgNode(im.text, n, parent, P); }
    else {
      node = figma.createRectangle(); parent.appendChild(node); node.name = n.name;
      const h = n.src ? imageHash(n.src) : null;
      node.fills = h ? [{ type: 'IMAGE', scaleMode: n.scaleMode || 'FILL', imageHash: h }] : (n.fills || []).map(paint).filter(Boolean);
      radius(node, n.radius); effects(node, n.effects); node.opacity = n.opacity == null ? 1 : n.opacity;
      place(node, n, P);
    }
  } else if (n.type === 'svg') {
    node = svgNode(n.svg, n, parent, P);
  } else if (n.type === 'text') {
    if (!n.text || !n.runs || !n.runs.length) return;
    node = figma.createText(); parent.appendChild(node); node.name = n.name;
    const f0 = await font(n.runs[0].font); node.fontName = f0;
    node.characters = n.text;
    node.textAutoResize = n.nowrap ? 'WIDTH_AND_HEIGHT' : 'NONE';
    node.textAlignHorizontal = n.align || 'LEFT'; node.textAlignVertical = n.valign || 'TOP';
    if (n.textCase && n.textCase !== 'ORIGINAL') node.textCase = n.textCase;
    node.lineHeight = n.lineHeight ? { unit: 'PIXELS', value: n.lineHeight } : { unit: 'AUTO' };
    const len = node.characters.length;
    for (const r of n.runs) {
      const a = Math.min(r.start, len), b = Math.min(r.end, len); if (b <= a) continue;
      node.setRangeFontName(a, b, await font(r.font)); node.setRangeFontSize(a, b, Math.max(1, r.font.size));
      if (r.fills) node.setRangeFills(a, b, r.fills.map(paint).filter(Boolean));
      else if (!n.fills) node.setRangeFills(a, b, [{ type: 'SOLID', color: rgb(r.color), opacity: r.color.a }]);
      node.setRangeTextDecoration(a, b, r.deco || 'NONE'); node.setRangeLetterSpacing(a, b, { unit: 'PIXELS', value: r.ls || 0 });
      if (r.decoColor) decoColor(node, a, b, r.decoColor);
      if (r.decoThick) { try { node.setRangeTextDecorationThickness(a, b, { unit: 'PIXELS', value: r.decoThick }); } catch (e) { warnOnce('deco-thick', e); } }
    }
    if (n.fills) { const f = n.fills.map(paint).filter(Boolean); if (f.length) node.fills = f; }
    node.opacity = n.opacity == null ? 1 : n.opacity;
    place(node, n, P);
  }
  return node;
}
const warned = {};
function warnOnce(k, e) { if (warned[k]) return; warned[k] = 1; say('  ' + k + ': ' + (e && e.message || e)); }
// text-decoration-color: the API takes { value: SolidPaint }; older builds have no setter at all (then Figma uses the text colour)
function decoColor(node, a, b, c) {
  const tries = [{ value: { type: 'SOLID', color: rgb(c), opacity: c.a } }, { value: { r: c.r, g: c.g, b: c.b, a: c.a } }];
  for (const v of tries) { try { node.setRangeTextDecorationColor(a, b, v); return; } catch (e) { warnOnce('deco-color ' + JSON.stringify(v).slice(0, 40), e); } }
}
function svgNode(svg, n, parent, P) {
  let node;
  try { node = figma.createNodeFromSvg(svg); } catch (e) { say('  SVG 실패: ' + n.name + ' ' + e.message); return null; }
  parent.appendChild(node); node.name = n.name; node.opacity = n.opacity == null ? 1 : n.opacity;
  place(node, n, P, true);
  return node;
}

async function buildSite(data, replace) {
  images = data.images || {}; for (const k in imgCache) delete imgCache[k];
  say(`${data.site}: 폰트 ${data.fonts.length}종 준비`);
  for (const f of data.fonts) { const [family, style] = f.split('|'); await font({ family, style }); }
  // one page per site; a page of that name is reused (new frames go below what is there), and when no page can be
  // added (the Starter plan allows 3 per file) the site goes into a section on the current page
  const bottom = (nodes) => nodes.reduce((m, n) => Math.max(m, n.y + n.height), -Infinity);
  let page = figma.root.children.find(p => p.name === data.site) || null, y0 = 0;
  if (page) {
    await page.loadAsync(); await figma.setCurrentPageAsync(page);
    if (replace) { for (const n of page.children.slice()) n.remove(); say('  같은 이름의 페이지를 비우고 새로 만듭니다'); }
    const b = bottom(page.children); y0 = isFinite(b) ? b + GAP : 0; if (y0) say('  같은 이름의 페이지가 있어 그 아래에 이어서 넣습니다');
  }
  else {
    try { page = figma.createPage(); page.name = data.site; await figma.setCurrentPageAsync(page); }
    catch (e) { // Starter plan: 3 pages per file. Take an empty page if there is one, else a section on the current page
      for (const p of figma.root.children) { await p.loadAsync(); if (!p.children.length) { page = p; break; } }
      if (page) { page.name = data.site; await figma.setCurrentPageAsync(page); say('  새 페이지를 만들 수 없어 빈 페이지를 씁니다'); }
      else say('  새 페이지를 만들 수 없어(Starter 플랜은 파일당 3쪽) 현재 페이지에 섹션으로 넣습니다');
    }
  }
  let parent = page;
  if (!page) { const sec = figma.createSection(); sec.name = data.site; const others = figma.currentPage.children.slice(); figma.currentPage.appendChild(sec); const b = bottom(others); sec.x = 0; sec.y = isFinite(b) ? b + GAP : 0; parent = sec; }
  const cols = 4; let i = 0;
  for (const root of data.roots) {
    const x = data.layout === 'grid' ? (i % cols) * (root.w + GAP) : 0, y = data.layout === 'grid' ? Math.floor(i / cols) * (root.h + GAP) : (root.docY || 0);
    const frame = await build(Object.assign({}, root, { x: 0, y: 0, rot: 0 }), parent, { rot: 0, cx: root.w / 2, cy: root.h / 2, w: root.w, h: root.h, ux: 0, uy: 0 });
    frame.x = x; frame.y = y0 + y;
    say(`  ${root.name} (${count(root)} 레이어)`); i++;
    await new Promise(r => setTimeout(r, 0));
  }
  if (parent.type === 'SECTION') { const r = parent.children.reduce((m, n) => Math.max(m, n.x + n.width), 0), b = bottom(parent.children); parent.resizeWithoutConstraints(r + GAP, b + GAP); figma.viewport.scrollAndZoomIntoView([parent]); }
  else figma.viewport.scrollAndZoomIntoView(page.children);
}
function count(n) { return 1 + ((n.children || []).reduce((a, c) => a + count(c), 0)); }

figma.ui.onmessage = async (m) => {
  if (m.type === 'export') { // check: every top-level frame of every page as a 1x PNG, handed to the UI to save
    try {
      for (const page of figma.root.children) {
        await page.loadAsync();
        for (const n of page.children) {
          if (n.type !== 'FRAME' && n.type !== 'SECTION') continue;
          const bytes = await n.exportAsync({ format: 'PNG', constraint: { type: 'SCALE', value: 1 } });
          figma.ui.postMessage({ type: 'file', name: `${page.name}--${n.name.replace(/[^\w.-]+/g, '_')}.png`, bytes });
        }
      }
    } catch (e) { say('내보내기 오류: ' + (e && e.message || e)); }
    figma.ui.postMessage({ type: 'done' }); return;
  }
  if (m.type !== 'build') return;
  try { await buildSite(m.data, !!m.replace); } catch (e) { say('오류: ' + (e && e.message || e) + '\n' + (e && e.stack || '')); }
  figma.ui.postMessage({ type: 'done' });
};
