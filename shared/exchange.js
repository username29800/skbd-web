/*
 * sboard exchange formats — shared by the server (export / import of .skbd / .sbml), the pad (image + PDF export,
 * attachment import) and the tests.
 *
 * One document model, two encodings that carry the same data:
 *   .skbd  JSON  { format: 'skbd', version: 1, kind, app: 'sboard', exportedAt, ... }
 *   .sbml  XML   <sbml format="sbml" version="1" kind=".." app="sboard" exportedAt=".."> ... </sbml>
 *
 *   kind 'canvas'   canvas: { id, name, width, height, compressCount, version, cursor, created, migratedFrom,
 *                             base: { size: {w,h}, order: [id..], segs: { id: {src,x,y,w,h} } }, backup: [lines], history: [lines],
 *                             commits: "from-to from-to ..." (the history commit buffer's spans; absent: one entry each) }
 *                   sources: { sourceId: base64 raster blob }        every source the timeline needs (derived ones only
 *                                                                    when no history entry can recompute them)
 *                   attachments: { sourceId: { name, mime, size, data: base64, obj? } }   obj: a segObj's kind
 *                                    ('image' | 'text'); without it an attachment segment's original
 *   canvas.segObjMax  the canvas takes segObj segments, each at most this many bytes (absent: no segObj support)
 *                   segmentSources: { common: { segId: sourceId }, default: { segId: sourceId }, virtual: { segId: sourceId } }
 *                                   metadata: the source of every segment there is now, by kind (common = 일반, default
 *                                   = 기본, virtual = 가상). Written after a source GC; every source it names is in
 *                                   sources (derived ones too). The server fills common / default from the committed
 *                                   state; the pad adds virtual (its own, never committed) and with it
 *                   virtual: { order: [id..], segs: { id: {src,x,y,w,h,vobj?} } }   the virtual segments (pad export only; vobj: a virtual segObj card's record as JSON text)
 *   kind 'segment'  segment: { id, canvas, x, y, w, h, src }   raster: base64 blob   attachments (its own, if any)
 *   kind 'snippet'  snippet: { name, store, comment, by }       raster: base64 blob
 *   kind 'client'   client: { instance, items: { key: JSON value } }  a pad's own data that the server does not keep
 *                             (its settings, its temp buffer): the file of the file-oriented data storage model.
 *                             In .sbml each item is <item key=".." type="json">JSON text</item>. Not imported by the server.
 *
 * Image formats (png, jpeg, webp, pdf) are export-only renderings and import only as attachment segments.
 *
 *   encode(doc, 'skbd' | 'sbml') -> string        decode(text) -> doc (either encoding; validated shape)
 *   sniff(bytes) -> mime | null                    pdfFromRGB(w, h, zlibDeflatedRGB) -> Uint8Array (one-page PDF)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SBExchange = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const VERSION = 1;
  const KINDS = ['canvas', 'segment', 'snippet', 'client'];
  const DOC_FORMATS = ['skbd', 'sbml'];
  const IMAGE_FORMATS = ['png', 'jpeg', 'webp', 'pdf'];
  const MIME = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp', pdf: 'application/pdf', skbd: 'application/json', sbml: 'application/xml' };
  const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'application/pdf': 'pdf' };
  const ATTACH_MIMES = Object.keys(EXT);
  /* segObj (segment objects): files kept in a segment's place, shown as an icon card. Kinds: image, audio, video, text
   * and pdf (the spec's formats); any other file, or one over the canvas's limit, can only be a virtual segObj. */
  const OBJ_TYPES = { 'image/png': 'image', 'image/jpeg': 'image', 'image/bmp': 'image', 'image/gif': 'image', 'image/webp': 'image',
    'audio/mpeg': 'audio', 'audio/wav': 'audio', 'audio/opus': 'audio', 'audio/ogg': 'audio', 'audio/x-ms-wma': 'audio',
    'audio/midi': 'audio', 'audio/aac': 'audio', 'audio/mp4': 'audio',
    'video/mp4': 'video', 'video/quicktime': 'video', 'video/x-matroska': 'video', 'video/x-msvideo': 'video', 'video/webm': 'video',
    'text/plain': 'text', 'text/markdown': 'text', 'application/xml': 'text', 'application/pdf': 'pdf' };
  const OBJ_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/bmp': 'bmp', 'image/gif': 'gif', 'image/webp': 'webp',
    'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/opus': 'opus', 'audio/ogg': 'ogg', 'audio/x-ms-wma': 'wma',
    'audio/midi': 'mid', 'audio/aac': 'aac', 'audio/mp4': 'm4a',
    'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/x-matroska': 'mkv', 'video/x-msvideo': 'avi', 'video/webm': 'webm',
    'text/plain': 'txt', 'text/markdown': 'md', 'application/xml': 'xml', 'application/pdf': 'pdf' };
  /** more names a segObj's file may have (the first is OBJ_EXT's) */
  const OBJ_ALIAS = { midi: 'audio/midi', m4b: 'audio/mp4', mp4a: 'audio/mp4', oga: 'audio/ogg', m4v: 'video/mp4', qt: 'video/quicktime',
    markdown: 'text/markdown', jpeg: 'image/jpeg', mpga: 'audio/mpeg' };
  const OBJ_MIMES = Object.keys(OBJ_TYPES);
  const SEG_KINDS = ['common', 'default', 'virtual']; // segmentSources: 일반 / 기본 / 가상
  const NUM_ATTRS = new Set(['version', 'width', 'height', 'compressCount', 'cursor', 'created', 'x', 'y', 'w', 'h', 'size', 'segObjMax']);

  const fail = msg => { const e = new Error(msg); e.code = 'invalid'; return e; };

  /** File type from the first bytes (attachments must match their claimed type). */
  function sniff(u8) {
    const at = (o, s) => s.split('').every((ch, k) => u8[o + k] === ch.charCodeAt(0));
    if (!u8 || u8.length < 12) return null;
    if (u8[0] === 0x89 && at(1, 'PNG')) return 'image/png';
    if (u8[0] === 0xff && u8[1] === 0xd8 && u8[2] === 0xff) return 'image/jpeg';
    if (at(0, 'RIFF') && at(8, 'WEBP')) return 'image/webp';
    if (at(0, '%PDF-')) return 'application/pdf';
    if (at(0, 'GIF87a') || at(0, 'GIF89a')) return 'image/gif';
    if (at(0, 'BM') && u8.length >= 26 && (u8[14] | u8[15] << 8 | u8[16] << 16) >= 12) return 'image/bmp'; // file header + a DIB header size
    return null;
  }
  /**
   * Audio and video containers from their first bytes -> the types they can be, the likeliest first (an MP4 file may be
   * audio or video: its name decides), or null. Enough to tell what a file is, not to check that it plays.
   */
  function media(u8) {
    const at = (o, s) => s.split('').every((ch, k) => u8[o + k] === ch.charCodeAt(0));
    if (!u8 || u8.length < 12) return null;
    if (at(0, 'RIFF') && at(8, 'WAVE')) return ['audio/wav'];
    if (at(0, 'RIFF') && at(8, 'AVI ')) return ['video/x-msvideo'];
    if (at(0, 'OggS')) { // Ogg: Opus says so in its first packet
      for (let i = 26; i + 8 <= Math.min(u8.length, 96); i++) if (at(i, 'OpusHead')) return ['audio/opus', 'audio/ogg'];
      return ['audio/ogg', 'audio/opus'];
    }
    if (at(0, 'MThd')) return ['audio/midi'];
    if ([0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11].every((b, k) => u8[k] === b)) return ['audio/x-ms-wma']; // ASF
    if (at(0, 'ID3')) return ['audio/mpeg', 'audio/aac'];
    if (u8[0] === 0xff && (u8[1] & 0xe0) === 0xe0) { // an MPEG audio frame: layer bits 00 = AAC (ADTS), else MP3
      const layer = (u8[1] >> 1) & 3;
      if (!layer && (u8[1] & 0xf0) === 0xf0) return ['audio/aac'];
      if (layer) return ['audio/mpeg'];
    }
    if (at(4, 'ftyp')) { // ISO base media: the major brand
      const brand = String.fromCharCode(u8[8], u8[9], u8[10], u8[11]);
      if (brand === 'qt  ') return ['video/quicktime', 'video/mp4'];
      if (/^M4[AB]/.test(brand)) return ['audio/mp4', 'video/mp4'];
      return ['video/mp4', 'audio/mp4', 'video/quicktime'];
    }
    if (at(4, 'moov') || at(4, 'mdat') || at(4, 'wide') || at(4, 'free')) return ['video/quicktime', 'video/mp4']; // old QuickTime
    if (u8[0] === 0x1a && u8[1] === 0x45 && u8[2] === 0xdf && u8[3] === 0xa3) { // EBML: the doc type names WebM or Matroska
      const head = String.fromCharCode.apply(null, u8.subarray(0, Math.min(u8.length, 64)));
      return head.indexOf('webm') >= 0 ? ['video/webm'] : head.indexOf('matroska') >= 0 ? ['video/x-matroska', 'video/webm'] : ['video/webm', 'video/x-matroska'];
    }
    return null;
  }
  const extOf = name => { const m = /[.]([a-z0-9]+)$/i.exec(String(name || '')); return m ? m[1].toLowerCase() : ''; };
  /** the segObj type a file's name says (OBJ_EXT or OBJ_ALIAS), or null */
  function mimeByName(name) {
    const e = extOf(name); if (!e) return null;
    if (OBJ_ALIAS[e]) return OBJ_ALIAS[e];
    for (const m in OBJ_EXT) if (OBJ_EXT[m] === e) return m;
    return null;
  }
  /** UTF-8 text without NUL bytes (a text segObj) */
  function isText(u8) {
    if (!u8) return false;
    for (let i = 0; i < u8.length; i++) if (u8[i] === 0) return false;
    try { new TextDecoder('utf-8', { fatal: true }).decode(u8); return true; } catch (e) { return false; }
  }
  /** a segObj's type, checked against its content: the claimed mime when the bytes are that, else null */
  function objectType(u8, mime) {
    const kind = OBJ_TYPES[mime];
    if (kind === 'image' || kind === 'pdf') return sniff(u8) === mime ? mime : null;
    if (kind === 'audio' || kind === 'video') { const can = media(u8); return can && can.indexOf(mime) >= 0 ? mime : null; }
    if (kind === 'text') return isText(u8) ? mime : null;
    return null;
  }
  /** the segObj type of a file by its content (images, pdf, audio, video: its name picks between the types the content
   *  can be) or its name (texts); null = not a segObj format (only a virtual segObj then) */
  function objectMime(u8, name) {
    const s = sniff(u8);
    if (s && OBJ_TYPES[s]) return s;
    if (s) return null;
    const can = media(u8);
    if (can) { const n = mimeByName(name); return n && can.indexOf(n) >= 0 ? n : can[0]; }
    if (!isText(u8)) return null;
    const e = extOf(name);
    return e === 'md' || e === 'markdown' ? 'text/markdown' : e === 'xml' ? 'application/xml' : 'text/plain';
  }

  /* ---------------- XML (.sbml) ---------------- */
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  const unesc = s => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => e[0] === '#'
    ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
    : ENT[e] != null ? ENT[e] : m);
  function attrs(o) {
    let s = '';
    for (const k in o) if (o[k] != null && typeof o[k] !== 'object') s += ` ${k}="${esc(o[k])}"`;
    return s;
  }
  const el = (name, a, body) => body == null || body === '' ? `<${name}${attrs(a || {})}/>` : `<${name}${attrs(a || {})}>${body}</${name}>`;

  /** Small XML reader for the .sbml subset: elements, attributes, text, CDATA; declarations and comments skipped. */
  function parseXML(src) {
    let i = 0;
    const top = { name: '#doc', attrs: {}, children: [], text: '' }, stack = [top];
    const NAME = /^[A-Za-z_][\w.-]*/;
    while (i < src.length) {
      const lt = src.indexOf('<', i);
      const cur = stack[stack.length - 1];
      if (lt < 0) { cur.text += unesc(src.slice(i)); break; }
      if (lt > i) cur.text += unesc(src.slice(i, lt));
      if (src.startsWith('<?', lt)) { i = src.indexOf('?>', lt); if (i < 0) throw fail('bad xml declaration'); i += 2; continue; }
      if (src.startsWith('<!--', lt)) { i = src.indexOf('-->', lt); if (i < 0) throw fail('unclosed xml comment'); i += 3; continue; }
      if (src.startsWith('<![CDATA[', lt)) { const e = src.indexOf(']]>', lt); if (e < 0) throw fail('unclosed CDATA'); cur.text += src.slice(lt + 9, e); i = e + 3; continue; }
      if (src.startsWith('<!', lt)) throw fail('xml doctype / entities are not allowed');
      if (src[lt + 1] === '/') {
        const gt = src.indexOf('>', lt); if (gt < 0) throw fail('bad closing tag');
        const name = src.slice(lt + 2, gt).trim();
        if (stack.length < 2 || cur.name !== name) throw fail(`mismatched </${name}>`);
        stack.pop(); i = gt + 1; continue;
      }
      i = lt + 1;
      const nm = NAME.exec(src.slice(i, i + 64)); if (!nm) throw fail('bad tag name');
      const node = { name: nm[0], attrs: {}, children: [], text: '' };
      i += nm[0].length;
      for (;;) {
        while (/\s/.test(src[i])) i++;
        if (src[i] === '/' && src[i + 1] === '>') { i += 2; cur.children.push(node); break; }
        if (src[i] === '>') { i++; cur.children.push(node); stack.push(node); break; }
        const an = NAME.exec(src.slice(i, i + 64)); if (!an) throw fail(`bad attribute in <${node.name}>`);
        i += an[0].length;
        while (/\s/.test(src[i])) i++;
        if (src[i] !== '=') throw fail(`attribute ${an[0]} needs a value`);
        i++; while (/\s/.test(src[i])) i++;
        const q = src[i]; if (q !== '"' && q !== "'") throw fail('attribute values must be quoted');
        const e = src.indexOf(q, i + 1); if (e < 0) throw fail('unclosed attribute value');
        node.attrs[an[0]] = unesc(src.slice(i + 1, e)); i = e + 1;
      }
    }
    if (stack.length !== 1) throw fail(`unclosed <${stack[stack.length - 1].name}>`);
    const roots = top.children;
    if (roots.length !== 1) throw fail('xml must have exactly one root element');
    return roots[0];
  }
  const kids = (n, name) => n ? n.children.filter(c => c.name === name) : [];
  const kid = (n, name) => kids(n, name)[0] || null;
  function attrObj(n) {
    const o = {};
    for (const k in n.attrs) o[k] = NUM_ATTRS.has(k) && /^-?\d+(\.\d+)?$/.test(n.attrs[k]) ? Number(n.attrs[k]) : n.attrs[k];
    return o;
  }
  const b64text = n => (n ? n.text : '').replace(/\s+/g, '');

  function toSBML(doc) {
    const parts = [];
    const nl = '\n';
    if (doc.canvas) {
      const c = doc.canvas, b = c.base;
      const segs = b.order.map(id => '      ' + el('seg', Object.assign({ id }, b.segs[id]))).join(nl);
      const lines = (name, list) => list.length ? `    <${name}>${nl}${list.map(l => '      ' + el('e', null, esc(l))).join(nl)}${nl}    </${name}>` : `    <${name}/>`;
      parts.push(`  <canvas${attrs(Object.assign({}, c, { base: null, backup: null, history: null }))}>${nl}` +
        (b.order.length ? `    <base width="${b.size.w}" height="${b.size.h}">${nl}${segs}${nl}    </base>` : `    <base width="${b.size.w}" height="${b.size.h}"/>`) + nl +
        lines('backup', c.backup) + nl + lines('history', c.history) + nl + '  </canvas>');
    }
    if (doc.client) {
      const items = doc.client.items || {};
      parts.push(`  <client${attrs({ instance: doc.client.instance || '' })}>${nl}` +
        Object.keys(items).map(k => '    ' + el('item', { key: k, type: 'json' }, esc(JSON.stringify(items[k])))).join(nl) + `${nl}  </client>`);
    }
    if (doc.segment) parts.push('  ' + el('segment', doc.segment));
    if (doc.snippet) parts.push('  ' + el('snippet', doc.snippet));
    if (doc.raster != null) parts.push('  ' + el('raster', { encoding: 'base64' }, doc.raster));
    if (doc.segmentSources) {
      const ss = doc.segmentSources, rows = [];
      for (const k of SEG_KINDS) for (const id in ss[k] || {}) rows.push('    ' + el('seg', { kind: k, id, src: ss[k][id] }));
      parts.push(rows.length ? `  <segmentSources>${nl}${rows.join(nl)}${nl}  </segmentSources>` : '  <segmentSources/>');
    }
    if (doc.virtual) {
      const v = doc.virtual;
      parts.push(v.order.length ? `  <virtual>${nl}${v.order.map(id => '    ' + el('seg', Object.assign({ id }, v.segs[id]))).join(nl)}${nl}  </virtual>` : '  <virtual/>');
    }
    if (doc.sources) parts.push(`  <sources>${nl}` + Object.keys(doc.sources).map(id => '    ' + el('source', { id, encoding: 'base64' }, doc.sources[id])).join(nl) + `${nl}  </sources>`);
    if (doc.attachments && Object.keys(doc.attachments).length) {
      parts.push(`  <attachments>${nl}` + Object.keys(doc.attachments).map(src => {
        const a = doc.attachments[src];
        return '    ' + el('attachment', { src, name: a.name, mime: a.mime, size: a.size, obj: a.obj, encoding: 'base64' }, a.data);
      }).join(nl) + `${nl}  </attachments>`);
    }
    return `<?xml version="1.0" encoding="UTF-8"?>${nl}<sbml${attrs({ format: 'sbml', version: doc.version, kind: doc.kind, app: doc.app, exportedAt: doc.exportedAt })}>${nl}${parts.join(nl)}${nl}</sbml>${nl}`;
  }

  function fromSBML(text) {
    const r = parseXML(text);
    if (r.name !== 'sbml') throw fail('not an .sbml document (root must be <sbml>)');
    const doc = Object.assign(attrObj(r), { format: 'sbml' });
    const c = kid(r, 'canvas');
    if (c) {
      const b = kid(c, 'base') || { attrs: {}, children: [] }, ba = attrObj(b);
      const base = { size: { w: ba.width, h: ba.height }, order: [], segs: {} };
      for (const s of kids(b, 'seg')) {
        const o = attrObj(s), id = o.id; delete o.id;
        if (base.segs[id]) throw fail('duplicate segment in base: ' + id);
        base.order.push(id); base.segs[id] = o;
      }
      doc.canvas = Object.assign(attrObj(c), { base, backup: kids(kid(c, 'backup'), 'e').map(e => e.text.trim()), history: kids(kid(c, 'history'), 'e').map(e => e.text.trim()) });
    }
    const cl = kid(r, 'client');
    if (cl) {
      const items = {};
      for (const n of kids(cl, 'item')) {
        try { items[n.attrs.key] = JSON.parse(n.text); } catch (e) { throw fail('bad client item: ' + n.attrs.key); }
      }
      doc.client = { instance: cl.attrs.instance || '', items };
    }
    const sg = kid(r, 'segment'); if (sg) doc.segment = attrObj(sg);
    const sn = kid(r, 'snippet'); if (sn) doc.snippet = attrObj(sn);
    const ra = kid(r, 'raster'); if (ra) doc.raster = b64text(ra);
    const sx = kid(r, 'segmentSources');
    if (sx) {
      doc.segmentSources = { common: {}, default: {}, virtual: {} };
      for (const s of kids(sx, 'seg')) {
        const k = s.attrs.kind;
        if (SEG_KINDS.indexOf(k) < 0) throw fail('bad segment kind: ' + k);
        doc.segmentSources[k][s.attrs.id] = s.attrs.src;
      }
    }
    const vx = kid(r, 'virtual');
    if (vx) {
      doc.virtual = { order: [], segs: {} };
      for (const s of kids(vx, 'seg')) {
        const o = attrObj(s), id = o.id; delete o.id;
        if (doc.virtual.segs[id]) throw fail('duplicate virtual segment: ' + id);
        doc.virtual.order.push(id); doc.virtual.segs[id] = o;
      }
    }
    const so = kid(r, 'sources');
    if (so) { doc.sources = {}; for (const s of kids(so, 'source')) doc.sources[s.attrs.id] = b64text(s); }
    const at = kid(r, 'attachments');
    if (at) {
      doc.attachments = {};
      for (const a of kids(at, 'attachment')) { const o = attrObj(a); doc.attachments[o.src] = Object.assign({ name: o.name, mime: o.mime, size: o.size, data: b64text(a) }, o.obj ? { obj: o.obj } : {}); }
    }
    return doc;
  }

  /* ---------------- documents ---------------- */
  function encode(doc, format) {
    if (format === 'skbd') return JSON.stringify(Object.assign({}, doc, { format: 'skbd' }));
    if (format === 'sbml') return toSBML(doc);
    throw fail('document format must be skbd or sbml');
  }
  const isObj = o => o && typeof o === 'object' && !Array.isArray(o);
  const isB64 = s => typeof s === 'string' && /^[A-Za-z0-9+/]*={0,2}$/.test(s);
  /** Parse a .skbd or .sbml file (detected from its content) and check its shape. Rasters are checked by the caller. */
  function decode(text) {
    text = String(text || '').replace(/^﻿/, '');
    const t = text.trimStart();
    let doc;
    if (t[0] === '{') { try { doc = JSON.parse(t); } catch (e) { throw fail('not a valid .skbd file (bad JSON)'); } if (!isObj(doc) || doc.format !== 'skbd') throw fail('not an .skbd document (format must be "skbd")'); }
    else if (t[0] === '<') doc = fromSBML(t);
    else throw fail('not an sboard file: import takes .skbd (JSON) or .sbml (XML); images and PDF are attached as attachment segments');
    if (doc.version !== VERSION) throw fail(`unsupported ${doc.format} version ${doc.version} (this server reads version ${VERSION})`);
    if (KINDS.indexOf(doc.kind) < 0) throw fail('unknown document kind: ' + doc.kind);
    if (doc.kind === 'canvas') {
      const c = doc.canvas;
      if (!isObj(c) || !isObj(c.base) || !Array.isArray(c.base.order) || !isObj(c.base.segs) || !Array.isArray(c.backup) || !Array.isArray(c.history)) throw fail('canvas document is incomplete');
      if (!isObj(doc.sources)) throw fail('canvas document has no sources');
      for (const id in doc.sources) if (!isB64(doc.sources[id])) throw fail('bad source data: ' + id);
      if (doc.segmentSources != null) {
        const ss = doc.segmentSources;
        if (!isObj(ss)) throw fail('bad segment sources');
        for (const k in ss) {
          if (SEG_KINDS.indexOf(k) < 0 || !isObj(ss[k])) throw fail('bad segment sources: ' + k);
          for (const id in ss[k]) if (typeof ss[k][id] !== 'string' || !Object.prototype.hasOwnProperty.call(doc.sources, ss[k][id])) throw fail(`segment source of ${id} is not in the file`);
        }
      }
      if (doc.virtual != null) {
        const v = doc.virtual;
        if (!isObj(v) || !Array.isArray(v.order) || !isObj(v.segs) || v.order.length !== Object.keys(v.segs).length) throw fail('bad virtual segments');
        for (const id of v.order) {
          const g = v.segs[id];
          if (!isObj(g) || typeof g.src !== 'string' || !Object.prototype.hasOwnProperty.call(doc.sources, g.src)) throw fail('bad virtual segment: ' + id);
        }
      }
    } else if (doc.kind === 'client') {
      if (!isObj(doc.client) || !isObj(doc.client.items)) throw fail('client document is incomplete');
    } else {
      if (!isB64(doc.raster) || !doc.raster) throw fail(`${doc.kind} document has no raster`);
      if (doc.kind === 'segment' && !isObj(doc.segment)) throw fail('segment document is incomplete');
      if (doc.kind === 'snippet' && !isObj(doc.snippet)) throw fail('snippet document is incomplete');
    }
    if (doc.attachments != null) {
      if (!isObj(doc.attachments)) throw fail('bad attachments');
      for (const s in doc.attachments) {
        const a = doc.attachments[s];
        const known = isObj(a) && (a.obj ? OBJ_TYPES[a.mime] === a.obj : ATTACH_MIMES.indexOf(a.mime) >= 0);
        if (!known || !isB64(a.data)) throw fail('bad attachment for ' + s);
      }
    }
    return doc;
  }

  /* ---------------- PDF (one page, one image) ---------------- */
  /** A one-page PDF showing an RGB image at 0.75 pt per pixel (96 dpi). rgb = zlib-deflated w*h*3 bytes. */
  function pdfFromRGB(w, h, rgb) {
    const W = +(w * 0.75).toFixed(2), H = +(h * 0.75).toFixed(2);
    const content = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
    const objs = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`,
      [`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${rgb.length} >>\nstream\n`, rgb, '\nendstream'],
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    ];
    const chunks = [], offs = [];
    let n = 0;
    const put = x => { const b = typeof x === 'string' ? latin1(x) : x; chunks.push(b); n += b.length; };
    put('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
    objs.forEach((o, k) => { offs.push(n); put(`${k + 1} 0 obj\n`); (Array.isArray(o) ? o : [o]).forEach(put); put('\nendobj\n'); });
    const xref = n;
    put(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join(''));
    put(`trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    const out = new Uint8Array(n); let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    return out;
  }
  function latin1(s) { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 255; return u; }

  return { VERSION, KINDS, SEG_KINDS, DOC_FORMATS, IMAGE_FORMATS, MIME, EXT, ATTACH_MIMES, OBJ_TYPES, OBJ_EXT, OBJ_MIMES,
    sniff, media, mimeByName, isText, objectType, objectMime, encode, decode, parseXML, pdfFromRGB };
});
