/* walker.js - runs inside the page (Playwright page.evaluate). Turns a DOM subtree into a tree of
   plain objects the Figma plugin (plugin/code.js) rebuilds as frames, text, images and vectors.
   Every element becomes its own layer; coordinates are absolute CSS px relative to the root's box. */
(() => {
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'LINK', 'META', 'TITLE', 'HEAD', 'SOURCE', 'TRACK']);
  const INLINE_TEXT_TAGS = new Set(['SPAN', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'MARK', 'A', 'SMALL', 'SUB', 'SUP', 'BR', 'WBR', 'ABBR', 'CODE', 'LABEL', 'TIME']);
  const FONT_STYLE = { 100: 'Thin', 200: 'ExtraLight', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'SemiBold', 700: 'Bold', 800: 'ExtraBold', 900: 'Black' };
  const state = { rasters: [], fonts: new Set(), images: new Set(), warn: {}, dataImages: {}, dataN: 0 };
  const warn = (k) => { state.warn[k] = (state.warn[k] || 0) + 1; };
  const cs = (el, pseudo) => getComputedStyle(el, pseudo || null);
  const px = (v) => { const n = parseFloat(v); return isFinite(n) ? n : 0; };
  const r3 = (n) => Math.round(n * 100) / 100;

  function color(str) {
    if (!str) return null;
    let m = str.match(/^rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+%?))?\s*\)$/);
    if (m) { let a = m[4] === undefined ? 1 : (m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])); if (a <= 0) return null; return { r: +m[1] / 255, g: +m[2] / 255, b: +m[3] / 255, a }; }
    m = str.match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)$/);
    if (m) { const a = m[4] === undefined ? 1 : +m[4]; if (a <= 0) return null; return { r: +m[1], g: +m[2], b: +m[3], a }; }
    if (str === 'transparent') return null;
    warn('color:' + str); return null;
  }
  // split a CSS list on top-level commas (ignores commas inside parentheses)
  function splitTop(s, sep = ',') {
    const out = []; let d = 0, cur = '';
    for (const ch of s) { if (ch === '(') d++; else if (ch === ')') d--; if (ch === sep && d === 0) { out.push(cur.trim()); cur = ''; } else cur += ch; }
    if (cur.trim()) out.push(cur.trim()); return out;
  }
  function splitSpaces(s) { // split on spaces outside parentheses
    const out = []; let d = 0, cur = '';
    for (const ch of s) { if (ch === '(') d++; else if (ch === ')') d--; if (/\s/.test(ch) && d === 0) { if (cur) out.push(cur); cur = ''; } else cur += ch; }
    if (cur) out.push(cur); return out;
  }
  function matrix(el) {
    const t = cs(el).transform; if (!t || t === 'none') return { s: 1, rot: 0 };
    const m = t.match(/^matrix\(([^)]+)\)$/); if (!m) { warn('transform3d'); return { s: 1, rot: 0 }; }
    const [a, b] = m[1].split(',').map(parseFloat);
    return { s: Math.hypot(a, b) || 1, rot: Math.atan2(b, a) * 180 / Math.PI };
  }
  function radii(st, w, h) {
    const one = (v, w, h) => { const parts = v.split(' '); const f = (p, ref) => p.endsWith('%') ? parseFloat(p) / 100 * ref : px(p); const a = f(parts[0], w), b = parts[1] ? f(parts[1], h) : a; return Math.min(a, b); };
    return [one(st.borderTopLeftRadius, w, h), one(st.borderTopRightRadius, w, h), one(st.borderBottomRightRadius, w, h), one(st.borderBottomLeftRadius, w, h)];
  }
  function shadows(str) {
    if (!str || str === 'none') return [];
    return splitTop(str).map(s => {
      const inset = /\binset\b/.test(s); s = s.replace(/\binset\b/, '').trim();
      const cm = s.match(/(rgba?\([^)]*\)|color\([^)]*\))/); const c = cm ? color(cm[1]) : { r: 0, g: 0, b: 0, a: 1 }; if (!c) return null;
      const nums = s.replace(cm ? cm[1] : '', '').trim().split(/\s+/).map(px);
      return { inset, color: c, x: nums[0] || 0, y: nums[1] || 0, blur: nums[2] || 0, spread: nums[3] || 0 };
    }).filter(Boolean);
  }
  // ---- backgrounds -------------------------------------------------------------------------
  function stopsOf(parts, lengthPx) { // parts after the direction/shape part; returns gradientStops in 0..1
    const raw = [];
    for (const p of parts) {
      const toks = splitSpaces(p); const c = color(toks[0]) || { r: 0, g: 0, b: 0, a: 0 };
      const pos = toks.slice(1).map(t => t.endsWith('%') ? parseFloat(t) / 100 : (t.endsWith('px') ? px(t) / lengthPx : null));
      if (!pos.length) raw.push({ c, p: null }); else pos.forEach(pp => raw.push({ c, p: pp }));
    }
    if (!raw.length) return null;
    if (raw[0].p == null) raw[0].p = 0; if (raw[raw.length - 1].p == null) raw[raw.length - 1].p = 1;
    for (let i = 0; i < raw.length; i++) if (raw[i].p == null) { let j = i; while (raw[j].p == null) j++; const a = raw[i - 1].p, b = raw[j].p, n = j - i + 1; for (let k = i; k < j; k++) raw[k].p = a + (b - a) * (k - i + 1) / n; }
    for (let i = 0; i < raw.length; i++) if (raw[i].c.a === 0) { const nb = raw[i - 1] && raw[i - 1].c.a > 0 ? raw[i - 1].c : (raw[i + 1] && raw[i + 1].c.a > 0 ? raw[i + 1].c : null); if (nb) raw[i].c = { r: nb.r, g: nb.g, b: nb.b, a: 0 }; }
    let last = 0; const out = raw.map(s => { const p = Math.max(0, Math.min(1, Math.max(last, s.p))); last = p; return { position: p, color: s.c }; });
    for (let i = out.length - 2; i >= 0; i--) out[i].position = Math.max(0, Math.min(out[i].position, out[i + 1].position - 0.01)); // keep stops strictly increasing (a 100%/101% hard edge otherwise collapses into one solid fill)
    return out.map(s => ({ position: r3(s.position), color: s.color }));
  }
  function gradient(str, w, h) {
    let m = str.match(/^(repeating-)?linear-gradient\((.*)\)$/s);
    if (m) {
      if (m[1]) return null;
      const parts = splitTop(m[2]); let deg = 180;
      if (/^-?[\d.]+deg$/.test(parts[0])) deg = parseFloat(parts.shift());
      else if (/^to /.test(parts[0])) { const d = parts.shift().slice(3).split(' '); const map = { top: 0, right: 90, bottom: 180, left: 270 }; if (d.length === 1) deg = map[d[0]]; else { const v = d.includes('top') ? -1 : 1, hz = d.includes('left') ? -1 : 1; deg = Math.atan2(hz * h, -v * w) * 180 / Math.PI; if (deg < 0) deg += 360; } }
      else if (/^[\d.]+turn$/.test(parts[0])) deg = parseFloat(parts.shift()) * 360;
      const rad = deg * Math.PI / 180, dx = Math.sin(rad), dy = -Math.cos(rad), L = Math.abs(w * dx) + Math.abs(h * dy) || 1;
      const stops = stopsOf(parts, L); if (!stops) return null;
      const a = w * dx / L, b = h * dy / L, c = 0.5 - (w * dx + h * dy) / (2 * L);
      return { type: 'GRADIENT_LINEAR', gradientStops: stops, gradientTransform: [[r3(a), r3(b), r3(c)], [r3(-b), r3(a), 0.5]] };
    }
    m = str.match(/^(repeating-)?radial-gradient\((.*)\)$/s);
    if (m) {
      if (m[1]) return null;
      const parts = splitTop(m[2]); let shape = 'ellipse', size = 'farthest-corner', cx = 0.5, cy = 0.5, rx = null, ry = null;
      if (!/^(rgba?|color)\(/.test(splitSpaces(parts[0])[0])) { // first part describes shape/size/position
        const head = parts.shift(); const [sz, pos] = head.split(/\s+at\s+/);
        const sToks = splitSpaces(sz || '');
        for (const t of sToks) { if (t === 'circle' || t === 'ellipse') shape = t; else if (/^(closest|farthest)-(side|corner)$/.test(t)) size = t; }
        const lens = sToks.filter(t => /^[\d.]+(px|%)$/.test(t));
        if (lens.length) { const f = (t, ref) => t.endsWith('%') ? parseFloat(t) / 100 * ref : px(t); rx = f(lens[0], w); ry = lens[1] ? f(lens[1], h) : (shape === 'circle' ? rx : f(lens[0], h)); if (lens.length === 1 && shape !== 'circle') ry = f(lens[0], h); if (lens.length === 1) shape = 'circle'; }
        if (pos) { const pt = splitSpaces(pos); const f = (t, ref) => t === 'center' ? 0.5 : t === 'left' || t === 'top' ? 0 : t === 'right' || t === 'bottom' ? 1 : (t.endsWith('%') ? parseFloat(t) / 100 : px(t) / ref); cx = f(pt[0], w); cy = pt[1] ? f(pt[1], h) : 0.5; }
      }
      if (rx == null) {
        const dxs = [cx * w, (1 - cx) * w], dys = [cy * h, (1 - cy) * h];
        if (size === 'closest-side') { rx = Math.min(...dxs); ry = Math.min(...dys); if (shape === 'circle') rx = ry = Math.min(rx, ry); }
        else if (size === 'farthest-side') { rx = Math.max(...dxs); ry = Math.max(...dys); if (shape === 'circle') rx = ry = Math.max(rx, ry); }
        else { const fx = size === 'closest-corner' ? Math.min(...dxs) : Math.max(...dxs), fy = size === 'closest-corner' ? Math.min(...dys) : Math.max(...dys); if (shape === 'circle') rx = ry = Math.hypot(fx, fy); else { rx = fx * Math.SQRT2; ry = fy * Math.SQRT2; } }
      }
      const stops = stopsOf(parts, shape === 'circle' ? rx : Math.max(rx, 1)); if (!stops) return null; // px stops are read against rx
      if (!rx || !ry) return null;
      const fx = rx / w, fy = ry / h;
      return { type: 'GRADIENT_RADIAL', gradientStops: stops, gradientTransform: [[r3(1 / (2 * fx)), 0, r3(0.5 - cx / (2 * fx))], [0, r3(1 / (2 * fy)), r3(0.5 - cy / (2 * fy))]] };
    }
    return null;
  }
  function backgrounds(el, st, w, h, scale = 1) { // returns {fills:[], raster:bool, extra:[{x,y,w,h,fill}]}
    // extra: gradient layers with a size and no-repeat (the 2px underline bars under <u>) - drawn as their own rect
    const fills = [], extra = [];
    const bc = color(st.backgroundColor); if (bc) fills.push({ type: 'SOLID', color: bc });
    if (st.backgroundImage && st.backgroundImage !== 'none') {
      const layers = splitTop(st.backgroundImage), sizes = splitTop(st.backgroundSize), reps = splitTop(st.backgroundRepeat), pxs = splitTop(st.backgroundPositionX), pys = splitTop(st.backgroundPositionY);
      const pick = (a, i) => a[i % a.length] || 'auto';
      for (let i = layers.length - 1; i >= 0; i--) { // CSS lists the top layer first; Figma paints the last fill on top
        const L = layers[i], sz = pick(sizes, i);
        if (L === 'none') continue;
        const um = L.match(/^url\("?([^")]+)"?\)$/);
        if (um) { const src = new URL(um[1], location.href).href; state.images.add(src); fills.push({ type: 'IMAGE', src, scaleMode: sz === 'contain' ? 'FIT' : 'FILL' }); continue; }
        if (sz !== 'auto' && sz !== 'auto auto') {
          if (pick(reps, i) === 'no-repeat' && !/^(cover|contain)$/.test(sz)) {
            const t = sz.split(' '); const len = (v, ref) => v === 'auto' ? ref : v.endsWith('%') ? parseFloat(v) / 100 * ref : px(v) * scale;
            const lw = len(t[0], w), lh = len(t[1] || 'auto', h); if (lw < 0.5 || lh < 0.5) continue; // 0-size layer paints nothing
            const pos = (v, ref, l) => v.endsWith('%') ? parseFloat(v) / 100 * (ref - l) : px(v) * scale;
            const g = gradient(L, lw, lh); if (!g) { warn('bg:' + L.slice(0, 40)); return { fills, raster: true, extra }; }
            extra.push({ x: r3(pos(pick(pxs, i), w, lw)), y: r3(pos(pick(pys, i), h, lh)), w: r3(lw), h: r3(lh), fill: g }); continue;
          }
          return { fills, raster: true, extra }; // patterned (grid) backgrounds
        }
        const g = gradient(L, w, h); if (!g) { warn('bg:' + L.slice(0, 40)); return { fills, raster: true, extra }; }
        fills.push(g);
      }
    }
    return { fills, raster: false, extra };
  }
  // gradient text (background-clip: text): the paints go on the text layer; a gradient drawn for the element box
  // (ex,ey,ew,eh) is re-expressed relative to the text box (tx,ty,tw,th) that will carry it
  function reframe(pnt, ex, ey, ew, eh, tx, ty, tw, th) { // a gradient computed for box e, carried by box t
    if (!pnt.gradientTransform) return pnt;
    const sx = tw / ew, sy = th / eh, ox = (tx - ex) / ew, oy = (ty - ey) / eh;
    const [[a, b, c], [d, e, f]] = pnt.gradientTransform;
    return { ...pnt, gradientTransform: [[r3(a * sx), r3(b * sy), r3(a * ox + b * oy + c)], [r3(d * sx), r3(e * sy), r3(d * ox + e * oy + f)]] };
  }
  function textPaints(el, st, ex, ey, ew, eh, tx, ty, tw, th) {
    const bg = backgrounds(el, st, ew, eh); if (bg.raster) warn('text-gradient-raster');
    return bg.fills.map(pnt => reframe(pnt, ex, ey, ew, eh, tx, ty, tw, th));
  }
  // the background a root screen is seen against: its own, else the nearest ancestor's (the deck's .screen carries the
  // blob gradients; apple's body has them with background-attachment: fixed, i.e. sized and placed like the viewport)
  function inheritedBackground(root, r) {
    for (let a = root.parentElement; a; a = a.parentElement) {
      const ast = cs(a); const fixedBg = /fixed/.test(ast.backgroundAttachment); const ar = a.getBoundingClientRect();
      const bx = fixedBg ? r.left : ar.left, by = fixedBg ? r.top : ar.top, bw = fixedBg ? innerWidth : ar.width, bh = fixedBg ? innerHeight : ar.height;
      const bg = backgrounds(a, ast, bw, bh);
      if (!bg.fills.length) continue;
      if (bg.raster) warn('root-bg-raster');
      return bg.fills.map(pnt => reframe(pnt, bx, by, bw, bh, r.left, r.top, r.width, r.height));
    }
    return [];
  }
  const clipsText = (st) => st.webkitBackgroundClip === 'text' || st.backgroundClip === 'text';
  // ---- borders -------------------------------------------------------------------------------
  function borders(st) {
    const side = (p) => { const wv = px(st['border' + p + 'Width']); const c = color(st['border' + p + 'Color']); const s = st['border' + p + 'Style']; return (wv > 0 && c && s !== 'none' && s !== 'hidden') ? { w: wv, c, s } : null; };
    const t = side('Top'), r = side('Right'), b = side('Bottom'), l = side('Left');
    const all = [t, r, b, l];
    if (all.every(Boolean) && all.every(x => Math.abs(x.w - t.w) < 0.01 && JSON.stringify(x.c) === JSON.stringify(t.c))) return { stroke: { w: t.w, c: t.c, dash: t.s === 'dashed' || t.s === 'dotted' } };
    if (all.some(Boolean)) return { sides: { top: t, right: r, bottom: b, left: l } };
    return {};
  }
  function outline(st) {
    const w = px(st.outlineWidth), c = color(st.outlineColor);
    if (w > 0 && c && st.outlineStyle !== 'none') return { w, c, offset: px(st.outlineOffset) };
    return null;
  }
  // ---- text ---------------------------------------------------------------------------------
  function fontOf(st, scale) {
    const fam = splitTop(st.fontFamily)[0].replace(/^["']|["']$/g, '');
    const wgt = Math.round(px(st.fontWeight) / 100) * 100 || 400;
    const family = /pretendard/i.test(fam) ? 'Pretendard' : fam;
    const style = FONT_STYLE[Math.max(100, Math.min(900, wgt))] || 'Regular';
    state.fonts.add(family + '|' + style);
    return { family, style, size: r3(px(st.fontSize) * scale), italic: st.fontStyle === 'italic' };
  }
  function decoOf(el, leaf) { // text-decoration is drawn by ancestors too; look up to the leaf. Returns {line, color, thick}
    let n = el; while (n) { const s = cs(n); const d = s.textDecorationLine; if (d && d !== 'none') { const line = d.includes('line-through') ? 'STRIKETHROUGH' : (d.includes('underline') ? 'UNDERLINE' : 'NONE'); const t = s.textDecorationThickness; return { line, color: color(s.textDecorationColor), thick: /px$/.test(t) ? px(t) : null }; } if (n === leaf) break; n = n.parentElement; }
    return { line: 'NONE', color: null, thick: null };
  }
  function isInlineBox(el) { const d = cs(el).display; return d === 'inline' || d === 'contents'; }
  function hasVisualBox(st) { return !!(color(st.backgroundColor) || (st.backgroundImage && st.backgroundImage !== 'none') || borders(st).stroke || borders(st).sides || (st.boxShadow && st.boxShadow !== 'none') || outline(st)); }
  function isTextLeaf(el) {
    if (!el.textContent.trim()) return false;
    for (const d of el.querySelectorAll('*')) {
      if (d.tagName === 'BR' || d.tagName === 'WBR') continue;
      if (!INLINE_TEXT_TAGS.has(d.tagName) || !isInlineBox(d)) return false;
      if (cs(d).display === 'none') continue;
    }
    return true;
  }
  function normalLH(st) { // Chrome's `line-height: normal` for this font, measured once per family/size/weight
    const k = [st.fontFamily, st.fontSize, st.fontWeight, st.fontStyle].join('|'); const c = normalLH.c || (normalLH.c = {}); if (c[k]) return c[k];
    const d = document.createElement('div'); d.textContent = 'Xg\ud55c'; d.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;line-height:normal;font-family:${st.fontFamily};font-size:${st.fontSize};font-weight:${st.fontWeight};font-style:${st.fontStyle}`;
    document.body.appendChild(d); const h = d.getBoundingClientRect().height; d.remove(); return (c[k] = h);
  }
  // one text node's characters with the box Chrome drew each glyph in. A glyph that sits below the previous one starts
  // a new line: the break goes into the characters as '\n', so the Figma text keeps Chrome's wrapping instead of re-wrapping
  function scanText(n, el, scale, chars, geo) {
    const st = cs(el); const f = fontOf(st, scale); const c = color(st.color) || { r: 0, g: 0, b: 0, a: 1 }; const deco = decoOf(el, geo.leaf);
    const ls = st.letterSpacing === 'normal' ? 0 : px(st.letterSpacing) * scale; const run = { f, c, deco: deco.line, decoColor: deco.line !== 'NONE' ? deco.color : null, decoThick: deco.line !== 'NONE' && deco.thick ? r3(deco.thick * scale) : null, ls, el };
    const pre = st.whiteSpace === 'pre' || st.whiteSpace === 'pre-wrap' || st.whiteSpace === 'break-spaces';
    const s = n.nodeValue; const rng = document.createRange();
    for (let i = 0; i < s.length;) {
      const cp = s.codePointAt(i), ch = String.fromCodePoint(cp), len = ch.length, i0 = i; i += len;
      if (ch === '\n' && pre) { chars.push({ ch: '\n', run }); geo.last = null; continue; }
      if (/[\t\n\r ]/.test(ch)) { chars.push({ ch: ' ', run }); continue; }
      rng.setStart(n, i0); rng.setEnd(n, i0 + len); const r = geo.unrot ? geo.unrot(rng.getBoundingClientRect()) : rng.getBoundingClientRect();
      if (r.width < 0.01 && r.height < 0.01) { chars.push({ ch, run }); continue; }
      if (geo.last && r.top >= geo.last.bottom - 1) { chars.push({ ch: '\n', run }); geo.last = null; }
      if (!geo.last) geo.lines.push({ top: r.top, bottom: r.bottom, left: r.left, right: r.right });
      const ln = geo.lines[geo.lines.length - 1]; ln.top = Math.min(ln.top, r.top); ln.bottom = Math.max(ln.bottom, r.bottom); ln.left = Math.min(ln.left, r.left); ln.right = Math.max(ln.right, r.right);
      geo.last = r; chars.push({ ch, run });
      if (run.deco === 'STRIKETHROUGH' && run.decoColor) { // Figma colours underlines only: a coloured line-through is drawn as its own rect
        const li = geo.lines.length - 1, last = geo.strikes[geo.strikes.length - 1];
        if (last && last.line === li && last.run === run) { last.right = Math.max(last.right, r.right); last.left = Math.min(last.left, r.left); }
        else geo.strikes.push({ line: li, run, left: r.left, right: r.right, top: r.top, size: f.size, color: run.decoColor, thick: run.decoThick });
      }
    }
  }
  // Pretendard metrics (OS/2 and hhea, per em): where Chrome puts the line-through inside a glyph's content box
  const ASCENT = 1950 / 2048, STRIKE_POS = 652 / 2048, STRIKE_SIZE = 139 / 2048;
  // characters -> text, runs and the box: x/y is where Chrome's first line box starts, lineHeight is the measured line
  // pitch (or the computed line-height for one line), so glyphs land where Chrome drew them
  function finishText(chars, geo, leafSt, scale, origin, gradOf) {
    // collapse whitespace at the ends and around line breaks
    const keep = []; for (let i = 0; i < chars.length; i++) { const c = chars[i]; if (c.ch === ' ') { const prev = keep.length ? keep[keep.length - 1].ch : '\n'; let next = null; for (let j = i + 1; j < chars.length; j++) { if (chars[j].ch !== ' ') { next = chars[j].ch; break; } } if (prev === '\n' || prev === ' ' || next === null || next === '\n') continue; } keep.push(c); }
    let text = ''; const runs = []; let cur = null;
    for (const c of keep) { const run = c.run || (cur && cur.run) || (keep.find(k => k.run) || {}).run; if (!cur || cur.run !== run) { cur = { start: text.length, end: text.length, run }; runs.push(cur); } text += c.ch; cur.end = text.length; }
    const tt = leafSt.textTransform; const textCase = tt === 'uppercase' ? 'UPPER' : tt === 'lowercase' ? 'LOWER' : tt === 'capitalize' ? 'TITLE' : 'ORIGINAL';
    const align = { left: 'LEFT', start: 'LEFT', right: 'RIGHT', end: 'RIGHT', center: 'CENTER', justify: 'JUSTIFIED', '-webkit-center': 'CENTER' }[leafSt.textAlign] || 'LEFT';
    const lines = geo.lines; let L = null, box = null;
    if (lines.length) {
      const u = { l: Math.min(...lines.map(l => l.left)), t: lines[0].top, r: Math.max(...lines.map(l => l.right)) };
      L = lines.length > 1 ? (lines[lines.length - 1].top - lines[0].top) / (lines.length - 1) : (leafSt.lineHeight === 'normal' ? normalLH(leafSt) : px(leafSt.lineHeight)) * scale;
      const h1 = lines[0].bottom - lines[0].top; // the glyph box sits centred in the line box, in Chrome and in Figma alike
      box = { x: r3(u.l - origin.x), y: r3(u.t - (L - h1) / 2 - origin.y), w: r3(u.r - u.l + 1), h: r3(L * lines.length) };
    }
    const strikes = geo.strikes.map(k => { const th = k.thick || k.size * STRIKE_SIZE; return { type: 'rect', name: 'line-through', x: r3(k.left - origin.x), y: r3(k.top + k.size * (ASCENT - STRIKE_POS) - th / 2 - origin.y), w: r3(k.right - k.left), h: r3(th), fills: [{ type: 'SOLID', color: k.color }], radius: [0, 0, 0, 0], opacity: 1 }; });
    const drawn = (r) => r.deco === 'STRIKETHROUGH' && r.decoColor; // drawn as a rect above: the text itself carries no decoration
    return { text, runs: runs.filter(r => r.run).map(r => ({ start: r.start, end: r.end, font: r.run.f, color: r.run.c, deco: drawn(r.run) ? 'NONE' : r.run.deco, decoColor: !drawn(r.run) && r.run.decoColor || undefined, decoThick: !drawn(r.run) && r.run.decoThick || undefined, ls: r3(r.run.ls), grad: gradOf(r.run.el) })), lineHeight: L == null ? null : r3(L), align, textCase, nowrap: true, box, strikes };
  }
  // builds characters + runs for a text leaf; also collects highlight rects for inline descendants with a box
  function textOf(leaf, scale, origin, unrot = null) {
    const chars = []; const hl = []; const gradRuns = []; const leafSt = cs(leaf); const geo = { leaf, last: null, lines: [], strikes: [], unrot }; const U = unrot || ((q) => q);
    // an inline element's horizontal margin/padding/border = space before its first glyph and after its last one:
    // carried by the letter spacing of the character before / its last character
    const space = (d) => { for (let i = chars.length - 1; i >= 0; i--) { const c = chars[i]; if (c.ch === '\n') return; if (c.run) { chars[i] = { ...c, run: { ...c.run, ls: c.run.ls + d } }; return; } } };
    const walk = (n, el) => {
      if (n.nodeType === 3) { scanText(n, el, scale, chars, geo); return; }
      if (n.nodeType !== 1) return; if (n.tagName === 'BR') { chars.push({ ch: '\n', run: null }); geo.last = null; return; }
      const st = cs(n); if (st.display === 'none') return;
      if (n !== leaf && clipsText(st)) { const rr = U(n.getBoundingClientRect()); if (rr.width > 0.5) gradRuns.push({ el: n, st, x: rr.left - origin.x, y: rr.top - origin.y, w: rr.width, h: rr.height }); }
      else if (n !== leaf && hasVisualBox(st)) { for (const r of [...n.getClientRects()].map(U)) { const w = r.width, h = r.height; if (w < 0.5 || h < 0.5) continue; const bg = backgrounds(n, st, w, h, scale); const b = borders(st); if (bg.fills.length || b.stroke || b.sides) hl.push({ type: 'rect', name: 'highlight ' + nameOf(n), x: r3(r.left - origin.x), y: r3(r.top - origin.y), w: r3(w), h: r3(h), fills: bg.fills, radius: radii(st, w, h), stroke: b.stroke || null, sides: b.sides || null, opacity: 1 }); for (const e of bg.extra) hl.push({ type: 'rect', name: 'highlight ' + nameOf(n) + ' bg', x: r3(r.left - origin.x + e.x), y: r3(r.top - origin.y + e.y), w: e.w, h: e.h, fills: [e.fill], radius: [0, 0, 0, 0], stroke: null, opacity: 1 }); } }
      const ml = n !== leaf ? (px(st.marginLeft) + px(st.paddingLeft) + px(st.borderLeftWidth)) * scale : 0, mr = n !== leaf ? (px(st.marginRight) + px(st.paddingRight) + px(st.borderRightWidth)) * scale : 0;
      if (ml > 0.01) space(ml);
      for (const ch of n.childNodes) walk(ch, n);
      if (mr > 0.01) space(mr);
    };
    walk(leaf, leaf);
    const gradOf = (el) => { let n = el; while (n && n !== leaf) { const g = gradRuns.find(x => x.el === n); if (g) return g; n = n.parentElement; } return null; };
    return { ...finishText(chars, geo, leafSt, scale, origin, gradOf), hl, clipText: clipsText(leafSt) };
  }
  function nameOf(el) { let n = el.tagName.toLowerCase(); if (el.id) n += '#' + el.id; const cl = [...el.classList].filter(c => !/^(is-|fit$|reveal$|rv$)/.test(c)).slice(0, 3); if (cl.length) n += '.' + cl.join('.'); return n; }
  // ---- element -> node ------------------------------------------------------------------------
  function boxNode(el, st, r, w, h, origin, scale, rot, name) {
    const node = { type: 'frame', name, x: r3(r.left - origin.x), y: r3(r.top - origin.y), w: r3(w), h: r3(h), opacity: px(st.opacity), clip: ['hidden', 'clip', 'auto', 'scroll'].includes(st.overflowX) || ['hidden', 'clip', 'auto', 'scroll'].includes(st.overflowY), children: [] };
    const bg = clipsText(st) ? { fills: [], raster: false, extra: [] } : backgrounds(el, st, w, h, scale); node.fills = bg.fills;
    if (bg.raster) { node.raster = state.rasters.push(el) - 1; }
    if (Math.abs(rot) > 0.01) { node.rot = r3(rot); const ow = el.offsetWidth * scale, oh = el.offsetHeight * scale; node.w = r3(ow); node.h = r3(oh); node.cx = r3(r.left + r.width / 2 - origin.x); node.cy = r3(r.top + r.height / 2 - origin.y); node.x = node.ux = r3(node.cx - ow / 2); node.y = node.uy = r3(node.cy - oh / 2); }
    for (const e of bg.extra) node.children.push({ type: 'rect', name: name + ' bg', x: r3(node.x + e.x), y: r3(node.y + e.y), w: e.w, h: e.h, fills: [e.fill], radius: [0, 0, 0, 0], opacity: 1 });
    node.radius = radii(st, w / scale, h / scale).map(v => r3(v * scale));
    const b = borders(st); if (b.stroke) node.stroke = { w: r3(b.stroke.w * scale), c: b.stroke.c, dash: b.stroke.dash, align: 'INSIDE' }; if (b.sides) node.sides = b.sides;
    const o = outline(st); if (o) { if (node.stroke) node.outline = o; else node.stroke = { w: r3(o.w * scale), c: o.c, align: o.offset < 0 ? 'INSIDE' : 'OUTSIDE' }; }
    node.effects = shadows(st.boxShadow).map(s => ({ ...s, x: r3(s.x * scale), y: r3(s.y * scale), blur: r3(s.blur * scale), spread: r3(s.spread * scale) }));
    const bm = (st.filter || '').match(/blur\(([\d.]+)px\)/); if (bm) node.effects.push({ type: 'LAYER_BLUR', blur: r3(parseFloat(bm[1]) * scale) });
    return node;
  }
  function triangleSvg(st, name, ax, ay, scale, opacity) {
    const bw = { t: px(st.borderTopWidth), r: px(st.borderRightWidth), b: px(st.borderBottomWidth), l: px(st.borderLeftWidth) };
    const cT = color(st.borderTopColor), cR = color(st.borderRightColor), cB = color(st.borderBottomColor), cL = color(st.borderLeftColor);
    const Wb = bw.l + bw.r, Hb = bw.t + bw.b; const polys = [];
    const hex = (c) => `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${c.a})`;
    if (cT && st.borderTopStyle !== 'none') polys.push(`<polygon fill="${hex(cT)}" points="0,0 ${Wb},0 ${Wb - bw.r},${bw.t} ${bw.l},${bw.t}"/>`);
    if (cR && st.borderRightStyle !== 'none') polys.push(`<polygon fill="${hex(cR)}" points="${Wb},0 ${Wb},${Hb} ${Wb - bw.r},${Hb - bw.b} ${Wb - bw.r},${bw.t}"/>`);
    if (cB && st.borderBottomStyle !== 'none') polys.push(`<polygon fill="${hex(cB)}" points="${Wb},${Hb} 0,${Hb} ${bw.l},${Hb - bw.b} ${Wb - bw.r},${Hb - bw.b}"/>`);
    if (cL && st.borderLeftStyle !== 'none') polys.push(`<polygon fill="${hex(cL)}" points="0,${Hb} 0,0 ${bw.l},${bw.t} ${bw.l},${Hb - bw.b}"/>`);
    if (!polys.length) return null;
    return { type: 'svg', name, x: r3(ax), y: r3(ay), w: r3(Wb * scale), h: r3(Hb * scale), svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${r3(Wb * scale)}" height="${r3(Hb * scale)}" viewBox="0 0 ${Wb} ${Hb}">${polys.join('')}</svg>`, opacity };
  }
  function measure(text, st) { const c = measure.c || (measure.c = document.createElement('canvas').getContext('2d')); c.font = `${st.fontStyle} ${st.fontWeight} ${st.fontSize} ${st.fontFamily}`; return c.measureText(text).width; }
  function pad(st, scale) { return { t: px(st.paddingTop) * scale + px(st.borderTopWidth) * scale, r: px(st.paddingRight) * scale + px(st.borderRightWidth) * scale, b: px(st.paddingBottom) * scale + px(st.borderBottomWidth) * scale, l: px(st.paddingLeft) * scale + px(st.borderLeftWidth) * scale }; }
  function pseudoNodes(el, which, st0, r0, origin, scale, rot = 0) {
    const st = cs(el, which); if (!st.content || st.content === 'none' || st.content === 'normal') return [];
    if (st.display === 'none') return [];
    const tilted = Math.abs(rot) > 0.01; // the element is rotated: r0 is its rotated bounding box, so work in the unrotated box (same centre, offset size)
    const C = { x: r0.left + r0.width / 2 - origin.x, y: r0.top + r0.height / 2 - origin.y };
    const w0 = tilted ? el.offsetWidth * scale : r0.width, h0 = tilted ? el.offsetHeight * scale : r0.height, L0 = tilted ? C.x + origin.x - w0 / 2 : r0.left, T0 = tilted ? C.y + origin.y - h0 / 2 : r0.top;
    let w = px(st.width), h = px(st.height), x, y;
    const abs = st.position === 'absolute' || st.position === 'fixed';
    const bw = { t: px(st.borderTopWidth), r: px(st.borderRightWidth), b: px(st.borderBottomWidth), l: px(st.borderLeftWidth) };
    const pw = px(st.paddingLeft) + px(st.paddingRight) + bw.l + bw.r, ph = px(st.paddingTop) + px(st.paddingBottom) + bw.t + bw.b;
    if (!abs && st.width !== 'auto' && st.height !== 'auto') { // in-flow box pseudo (numbered / check circles, legend swatches): a flex item beside the text
      const rng = document.createRange(); rng.selectNodeContents(el); const tr = rng.getBoundingClientRect();
      const pd = cs(el).display; const gap = /flex|grid/.test(pd) ? px(cs(el).columnGap) : 0;
      const W = px(st.width) + (st.boxSizing === 'border-box' ? 0 : pw), H = px(st.height) + (st.boxSizing === 'border-box' ? 0 : ph);
      const mx = which === '::before' ? (tr.width ? tr.left - origin.x - (gap + px(st.marginRight) + W) * scale : r0.left - origin.x + (px(st0.borderLeftWidth) + px(st0.paddingLeft)) * scale) : (tr.width ? tr.right - origin.x + (gap + px(st.marginLeft)) * scale : r0.right - origin.x - (px(st0.borderRightWidth) + px(st0.paddingRight) + W) * scale);
      const cTop = r0.top + (px(st0.borderTopWidth) + px(st0.paddingTop)) * scale, cH = r0.height - (px(st0.borderTopWidth) + px(st0.paddingTop) + px(st0.borderBottomWidth) + px(st0.paddingBottom)) * scale;
      const my = (/flex|grid/.test(pd) && cs(el).alignItems === 'center') ? cTop + cH / 2 - H * scale / 2 - origin.y : cTop - origin.y;
      let content = st.content.replace(/^"|"$/g, ''); if (/^counter\(/.test(content)) { let k = 0; for (const sib of el.parentElement.children) { k++; if (sib === el) break; } content = String(k); } else if (/^(attr|url)\(/.test(content)) content = '';
      const name = nameOf(el) + which; const node = { type: 'frame', name, x: r3(mx), y: r3(my), w: r3(W * scale), h: r3(H * scale), opacity: px(st.opacity), clip: false, children: [] };
      const bg = backgrounds(el, st, W * scale, H * scale); node.fills = bg.fills; if (bg.raster) node.fills = []; node.radius = radii(st, W, H).map(v => r3(v * scale));
      const b = borders(st); if (b.stroke) node.stroke = { w: r3(b.stroke.w * scale), c: b.stroke.c, dash: b.stroke.dash, align: 'INSIDE' }; node.effects = shadows(st.boxShadow);
      if (content) { const f = fontOf(st, scale); const c = color(st.color) || { r: 0, g: 0, b: 0, a: 1 }; node.children.push({ type: 'text', name: name + ' text', x: r3(mx + bw.l * scale), y: r3(my + bw.t * scale), w: r3((W - bw.l - bw.r) * scale), h: r3((H - bw.t - bw.b) * scale), text: content, runs: [{ start: 0, end: content.length, font: f, color: c, deco: 'NONE', ls: 0 }], lineHeight: null, align: 'CENTER', valign: 'CENTER', textCase: 'ORIGINAL', nowrap: false, opacity: 1 }); }
      return [node];
    }
    if (!abs) { // in-flow pseudo (list markers such as "◆" or "- "): text at the start of the first line
      const content = st.content.replace(/^"|"$/g, '');
      if (!content || /^(counter|attr|url)\(/.test(content) || (st.display !== 'inline' && st.display !== 'inline-block') || which !== '::before') { warn('pseudo-static:' + nameOf(el) + which); return []; }
      const f = fontOf(st, scale); const c = color(st.color) || { r: 0, g: 0, b: 0, a: 1 };
      const tw = measure(content, st), lh = st.lineHeight === 'normal' ? px(st.fontSize) * 1.3 : px(st.lineHeight);
      const x0 = r0.left + (px(st0.borderLeftWidth) + px(st0.paddingLeft) + px(st.marginLeft)) * scale - origin.x, y0 = r0.top + (px(st0.borderTopWidth) + px(st0.paddingTop)) * scale - origin.y;
      const node = { type: 'text', name: nameOf(el) + which, x: r3(x0), y: r3(y0), w: r3((tw + 1) * scale), h: r3(lh * scale), text: content, runs: [{ start: 0, end: content.length, font: f, color: c, deco: 'NONE', ls: 0 }], lineHeight: st.lineHeight === 'normal' ? null : r3(lh * scale), align: 'LEFT', textCase: 'ORIGINAL', nowrap: true, opacity: 1, advance: r3((tw + px(st.marginLeft) + px(st.marginRight)) * scale) };
      return [node];
    }
    const auto = (v) => v === 'auto';
    w = st.width === 'auto' ? null : w + (st.boxSizing === 'border-box' ? 0 : pw); h = st.height === 'auto' ? null : h + (st.boxSizing === 'border-box' ? 0 : ph);
    const base = { l: px(st0.borderLeftWidth), t: px(st0.borderTopWidth) }; const cw = w0 / scale - px(st0.borderLeftWidth) - px(st0.borderRightWidth), ch = h0 / scale - px(st0.borderTopWidth) - px(st0.borderBottomWidth);
    if (!auto(st.left)) x = px(st.left); else if (!auto(st.right) && w != null) x = cw - px(st.right) - w; else x = 0;
    if (!auto(st.top)) y = px(st.top); else if (!auto(st.bottom) && h != null) y = ch - px(st.bottom) - h; else y = 0;
    if (w == null) w = (!auto(st.left) && !auto(st.right)) ? cw - px(st.left) - px(st.right) : pw; if (h == null) h = (!auto(st.top) && !auto(st.bottom)) ? ch - px(st.top) - px(st.bottom) : ph;
    const t = cs(el, which).transform; let dx = 0, dy = 0, prot = 0, psc = 1; if (t && t !== 'none') { const m = t.match(/^matrix\(([^)]+)\)$/); if (m) { const v = m[1].split(',').map(parseFloat); dx = v[4]; dy = v[5]; prot = Math.atan2(v[1], v[0]) * 180 / Math.PI; psc = Math.hypot(v[0], v[1]) || 1; } }
    const sc0 = scale; scale = scale * psc; // transform-origin is the box centre: the box scales and turns about it
    const ax = L0 + (base.l + x + dx) * sc0 - origin.x + (w * sc0 - w * scale) / 2, ay = T0 + (base.t + y + dy) * sc0 - origin.y + (h * sc0 - h * scale) / 2;
    const name = nameOf(el) + which; const W = w * scale, H = h * scale;
    // a pseudo with its own transform (or inside a rotated element) carries the total angle and its true centre: the
    // unrotated-space centre turned about the element's centre by the element's angle
    const turn = (ux, uy) => { if (!tilted) return { cx: r3(ux), cy: r3(uy) }; const th = rot * Math.PI / 180, du = ux - C.x, dv = uy - C.y; return { cx: r3(C.x + du * Math.cos(th) - dv * Math.sin(th)), cy: r3(C.y + du * Math.sin(th) + dv * Math.cos(th)) }; };
    const spin = (node, x0 = ax, y0 = ay, w1 = W, h1 = H) => { const total = rot + prot; if (Math.abs(total) > 0.01) { Object.assign(node, { rot: r3(total), ux: r3(x0), uy: r3(y0) }, turn(x0 + w1 / 2, y0 + h1 / 2)); } return node; };
    const out = [];
    const content = st.content.replace(/^"|"$/g, '');
    const innerW = (w - bw.l - bw.r), innerH = (h - bw.t - bw.b);
    if (innerW <= 0.01 && innerH <= 0.01 && (bw.t || bw.r || bw.b || bw.l)) { const t = triangleSvg(st, name, ax, ay, scale, px(st.opacity)); return t ? [spin(t)] : []; }
    const node = spin({ type: 'frame', name, x: r3(ax), y: r3(ay), w: r3(W), h: r3(H), opacity: px(st.opacity), clip: false, children: [] });
    const bg = backgrounds(el, st, W, H, scale); node.fills = bg.fills; if (bg.raster) { warn('pseudo-raster:' + name); node.fills = []; }
    for (const e of bg.extra) node.children.push({ type: 'rect', name: name + ' bg', x: r3(ax + e.x), y: r3(ay + e.y), w: e.w, h: e.h, fills: [e.fill], radius: [0, 0, 0, 0], opacity: 1 });
    node.radius = radii(st, W, H).map(v => r3(v * scale));
    const b = borders(st); if (b.stroke) node.stroke = { w: r3(b.stroke.w * scale), c: b.stroke.c, dash: b.stroke.dash, align: 'INSIDE' }; if (b.sides) node.sides = b.sides;
    node.effects = shadows(st.boxShadow);
    if (content && content !== 'none' && !/^(counter|attr|url)\(/.test(content)) {
      const f = fontOf(st, scale); const c = color(st.color) || { r: 0, g: 0, b: 0, a: 1 };
      const tx = ax + (bw.l + px(st.paddingLeft)) * scale, ty = ay + (bw.t + px(st.paddingTop)) * scale, tw = Math.max(1, innerW - px(st.paddingLeft) - px(st.paddingRight)) * scale, th = Math.max(1, innerH - px(st.paddingTop) - px(st.paddingBottom)) * scale;
      const tilt = Math.abs(rot + prot) > 0.01; // in a turned box the text is sized to its box (an auto-sized text could not be centred)
      node.children.push(spin({ type: 'text', name: name + ' text', x: r3(tx), y: r3(ty), w: r3(tw), h: r3(th), text: content, runs: [{ start: 0, end: content.length, font: f, color: c, deco: 'NONE', ls: 0 }], lineHeight: st.lineHeight === 'normal' ? null : r3(px(st.lineHeight) * scale), align: { center: 'CENTER', right: 'RIGHT' }[st.textAlign] || 'LEFT', textCase: 'ORIGINAL', nowrap: !tilt, opacity: 1 }, tx, ty, tw, th));
    }
    if (!node.fills.length && !node.stroke && !node.sides && !node.children.length) return [];
    out.push(node); return out;
  }
  // a copy of an inline <svg> that carries its CSS as attributes: fill/stroke set by class rules, gradients defined in
  // another <svg>, and preserveAspectRatio="none" (the drawing is stretched to the box, strokes included) made explicit
  const SVG_PROPS = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-opacity', 'opacity', 'stop-color', 'stop-opacity', 'clip-rule', 'visibility'];
  function inlineProps(src, dst, isRoot) {
    const s = cs(src);
    for (const p of SVG_PROPS) { if (isRoot && (p === 'opacity' || p === 'visibility')) continue; let v = s.getPropertyValue(p); if (!v) continue; v = v.replace(/px\b/g, '').replace(/url\("?([^")]+)"?\)/, 'url($1)'); if (p === 'visibility' && v === 'visible') continue; dst.setAttribute(p, v); }
    dst.removeAttribute('class'); dst.removeAttribute('style');
  }
  function inlineSvg(el, w, h) {
    const clone = el.cloneNode(true);
    const orig = [el, ...el.querySelectorAll('*')], copy = [clone, ...clone.querySelectorAll('*')];
    orig.forEach((o, i) => { if (cs(o).display === 'none') { copy[i].setAttribute('display', 'none'); return; } inlineProps(o, copy[i], i === 0); });
    // gradients / patterns / markers defined elsewhere in the document
    const ids = new Set(); for (const m of clone.outerHTML.matchAll(/url\(#([\w-]+)\)/g)) ids.add(m[1]);
    for (const id of ids) { if (clone.querySelector('#' + CSS.escape(id))) continue; const def = document.getElementById(id); if (!def) continue; const dc = def.cloneNode(true); const dOrig = [def, ...def.querySelectorAll('*')], dCopy = [dc, ...dc.querySelectorAll('*')]; dOrig.forEach((o, i) => inlineProps(o, dCopy[i], false)); let defs = clone.querySelector('defs'); if (!defs) { defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs'); clone.insertBefore(defs, clone.firstChild); } defs.appendChild(dc); }
    clone.setAttribute('width', r3(w)); clone.setAttribute('height', r3(h)); clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const vb = (clone.getAttribute('viewBox') || '').split(/[\s,]+/).map(parseFloat);
    if (clone.getAttribute('preserveAspectRatio') === 'none' && vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g'); g.setAttribute('transform', `scale(${r3(w / vb[2])} ${r3(h / vb[3])}) translate(${-vb[0]} ${-vb[1]})`);
      for (const c of [...clone.childNodes]) { if (c.nodeType === 1 && c.tagName.toLowerCase() === 'defs') continue; g.appendChild(c); }
      clone.appendChild(g); clone.removeAttribute('viewBox'); clone.removeAttribute('preserveAspectRatio');
    }
    return clone.outerHTML;
  }
  // Runs fn with the element drawn upright: the rotation is taken out of every transform on the way up (scale and
  // translation stay), so Chrome reports glyph and child rects as laid out inside the box. map() moves such a rect
  // into the unrotated space the plugin uses for a turned frame: the box of the same size centred where the rotated
  // box is centred. r is the element's rotated bounding rect; ur (passed to fn) is its upright rect.
  function upright(el, r, fn) {
    const chain = [];
    for (let a = el; a && a !== document.documentElement; a = a.parentElement) {
      const t = cs(a).transform; if (!t || t === 'none') continue; const m = t.match(/^matrix\(([^)]+)\)$/); if (!m) continue;
      const v = m[1].split(',').map(parseFloat); if (Math.abs(Math.atan2(v[1], v[0])) < 1e-4) continue;
      chain.push({ a, prev: a.style.getPropertyValue('transform'), prio: a.style.getPropertyPriority('transform') });
      const sc = Math.hypot(v[0], v[1]) || 1; a.style.setProperty('transform', `matrix(${sc},0,0,${sc},${v[4]},${v[5]})`, 'important');
    }
    try {
      const ur = el.getBoundingClientRect(); const dx = r.left + r.width / 2 - (ur.left + ur.width / 2), dy = r.top + r.height / 2 - (ur.top + ur.height / 2);
      const map = (q) => ({ left: q.left + dx, top: q.top + dy, right: q.right + dx, bottom: q.bottom + dy, width: q.width, height: q.height });
      return fn(map, ur);
    } finally { for (const c of chain) { if (c.prev) c.a.style.setProperty('transform', c.prev, c.prio); else c.a.style.removeProperty('transform'); } }
  }
  function build(el, ctx) {
    if (SKIP_TAGS.has(el.tagName)) return [];
    const st = cs(el); if (st.display === 'none' || st.visibility === 'hidden') return [];
    if (st.display === 'contents') return [...el.children].flatMap(c => build(c, ctx));
    const m = matrix(el); const scale = ctx.scale * m.s, rot = ctx.rot + m.rot;
    const r = el.getBoundingClientRect(); const w = r.width, h = r.height;
    if (w < 0.5 && h < 0.5 && !el.children.length) return [];
    const origin = ctx.origin; const name = nameOf(el); const tag = el.tagName;
    const childCtx = { origin, scale, rot };
    const turned = Math.abs(rot) > 0.01;
    let node;
    if (tag === 'IMG' || tag === 'VIDEO' || tag === 'PICTURE' && el.querySelector('img')) {
      const img = tag === 'PICTURE' ? el.querySelector('img') : el; const src = tag === 'VIDEO' ? (el.poster ? new URL(el.poster, location.href).href : null) : (img.currentSrc || img.src);
      if (tag === 'VIDEO' && !src) return []; // a video with no poster shows the page's own poster image underneath; a dark box would hide it
      const fit = st.objectFit; const mode = fit === 'contain' || fit === 'scale-down' ? 'FIT' : 'FILL';
      const p = pad(st, scale); const box = boxNode(el, st, r, w, h, origin, scale, rot, name);
      const inner = { type: 'image', name: name + (tag === 'VIDEO' ? ' poster' : ''), x: r3(box.x + p.l), y: r3(box.y + p.t), w: r3(w - p.l - p.r), h: r3(h - p.t - p.b), src, scaleMode: mode, opacity: 1, radius: box.radius };
      if (src) state.images.add(src); else inner.fills = [{ type: 'SOLID', color: { r: 0.1, g: 0.1, b: 0.1, a: 1 } }];
      if (box.fills.length || box.stroke || box.sides || box.effects.length || box.children.length || p.l || p.t) { box.children.push(inner); return [box]; }
      inner.opacity = box.opacity; inner.effects = box.effects; if (box.rot) { inner.rot = box.rot; inner.cx = box.cx; inner.cy = box.cy; inner.w = box.w; inner.h = box.h; } return [inner];
    }
    if (tag === 'svg' || tag === 'SVG') {
      const sv = { type: 'svg', name, x: r3(r.left - origin.x), y: r3(r.top - origin.y), w: r3(w), h: r3(h), svg: inlineSvg(el, w, h), opacity: px(st.opacity) };
      if (turned) upright(el, r, (map, ur) => { const cx = r.left + r.width / 2 - origin.x, cy = r.top + r.height / 2 - origin.y; Object.assign(sv, { rot: r3(rot), cx: r3(cx), cy: r3(cy), w: r3(ur.width), h: r3(ur.height), ux: r3(cx - ur.width / 2), uy: r3(cy - ur.height / 2), svg: inlineSvg(el, ur.width, ur.height) }); });
      return [sv];
    }
    if (tag === 'CANVAS') { let src = null; try { src = el.toDataURL('image/png'); } catch (e) { warn('canvas-tainted'); } if (!src) return []; const key = 'canvas:' + (state.dataN++); state.dataImages[key] = src; return [{ type: 'image', name, x: r3(r.left - origin.x), y: r3(r.top - origin.y), w: r3(w), h: r3(h), src: key, scaleMode: 'FILL', opacity: px(st.opacity), radius: radii(st, w / scale, h / scale).map(v => r3(v * scale)) }]; }
    if (tag === 'IFRAME') { warn('unsupported:' + tag); return []; }
    if (el.clientWidth === 0 && el.clientHeight === 0 && !el.childNodes.length && (px(st.borderTopWidth) || px(st.borderLeftWidth))) { // 0x0 box drawn with borders = CSS triangle
      const ow = el.offsetWidth * scale, oh = el.offsetHeight * scale; const t = triangleSvg(st, name, r.left + r.width / 2 - ow / 2 - origin.x, r.top + r.height / 2 - oh / 2 - origin.y, scale, px(st.opacity));
      if (t) { if (Math.abs(rot) > 0.01) { t.rot = r3(rot); t.cx = r3(r.left + r.width / 2 - origin.x); t.cy = r3(r.top + r.height / 2 - origin.y); } return [t]; }
    }
    const leaf = isTextLeaf(el);
    node = boxNode(el, st, r, w, h, origin, scale, rot, name);
    const visual = node.fills.length || node.stroke || node.sides || node.effects.length || node.clip || node.raster != null || node.children.length;
    const p = pad(st, scale);
    if (leaf) {
      const t = turned ? upright(el, r, (map) => textOf(el, scale, origin, map)) : textOf(el, scale, origin);
      const box = t.box || { x: r3(node.x + p.l), y: r3(node.y + p.t), w: r3(Math.max(1, w - p.l - p.r)), h: r3(Math.max(1, h - p.t - p.b)) }; delete t.box;
      const strikes = t.strikes; delete t.strikes;
      const textNode = { type: 'text', name: visual ? name + ' text' : name, ...box, ...t, opacity: visual ? 1 : node.opacity };
      delete textNode.hl; if (!t.clipText && !t.runs.some(ru => ru.grad)) { delete textNode.clipText; textNode.runs = textNode.runs.map(ru => { const o = Object.assign({}, ru); delete o.grad; return o; }); }
      if (!visual && t.hl.length === 0 && !strikes.length && !node.rot && !t.clipText && !t.runs.some(ru => ru.grad) && !pseudoNodes(el, '::before', st, r, origin, scale, rot).length && !pseudoNodes(el, '::after', st, r, origin, scale, rot).length) return [textNode];
      if (t.clipText) textNode.fills = textPaints(el, st, node.x, node.y, w, h, textNode.x, textNode.y, textNode.w, textNode.h);
      textNode.runs = textNode.runs.map(ru => { const g = ru.grad; const o = Object.assign({}, ru); delete o.grad; if (g) o.fills = textPaints(g.el, g.st, g.x, g.y, g.w, g.h, textNode.x, textNode.y, textNode.w, textNode.h); return o; });
      delete textNode.clipText;
      node.children = [...node.children, ...pseudoNodes(el, '::before', st, r, origin, scale, rot), ...t.hl, textNode, ...strikes, ...pseudoNodes(el, '::after', st, r, origin, scale, rot)];
      return [node];
    }
    const kids = [];
    for (const ch of el.childNodes) {
      if (ch.nodeType === 3) {
        if (!ch.nodeValue.trim()) continue;
        const bare = (map) => { const chars = [], geo = { leaf: el, last: null, lines: [], strikes: [], unrot: map }; scanText(ch, el, scale, chars, geo); return finishText(chars, geo, st, scale, origin, () => null); };
        const t = turned ? upright(el, r, bare) : bare(null); if (!t.box || !t.text) continue;
        const box = t.box, strikes = t.strikes; delete t.box; delete t.strikes; t.runs.forEach(ru => delete ru.grad);
        kids.push({ type: 'text', name: name + ' text', ...box, ...t, align: 'LEFT', opacity: 1 }, ...strikes);
      } else if (ch.nodeType === 1) kids.push(...build(ch, childCtx));
    }
    node.children = [...node.children, ...pseudoNodes(el, '::before', st, r, origin, scale, rot), ...kids, ...pseudoNodes(el, '::after', st, r, origin, scale, rot)];
    if (!visual && !ctx.root && !node.rot && node.opacity === 1 && node.children.length === 1 && node.children[0].type !== 'text') return node.children; // transparent single-child wrapper: collapse (never the screen root itself)
    if (!visual && !node.children.length && !ctx.root) return [];
    return [node];
  }
  window.__walk = (root) => {
    state.rasters = []; state.warn = {}; state.dataImages = {};
    const r = root.getBoundingClientRect(); const st = cs(root);
    const ctx = { origin: { x: r.left, y: r.top }, scale: 1, rot: 0, root: true };
    const nodes = build(root, ctx);
    let tree = nodes.length === 1 && nodes[0].type === 'frame' ? nodes[0] : { type: 'frame', name: nameOf(root), x: 0, y: 0, w: r3(r.width), h: r3(r.height), fills: [], radius: [0, 0, 0, 0], effects: [], opacity: 1, clip: true, children: nodes };
    tree.x = 0; tree.y = 0; tree.clip = true;
    if (!tree.fills.length) { tree.fills = inheritedBackground(root, r); tree.bgInherited = tree.fills.length > 0; }
    if (!tree.fills.length) { const bb = color(cs(document.body).backgroundColor); if (bb) tree.fills = [{ type: 'SOLID', color: bb }]; }
    tree.fixed = st.position === 'fixed'; tree.z = parseInt(st.zIndex) || 0;
    return { tree, rasterCount: state.rasters.length, warn: state.warn, fonts: [...state.fonts], images: [...state.images], dataImages: state.dataImages };
  };
  window.__rasterEl = (i) => state.rasters[i];
})();
