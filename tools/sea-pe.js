/*
 * Windows single-executable injection without external tools: puts a Node SEA blob into a copy of node.exe.
 *
 * Node finds the blob of a single executable application as the PE resource RT_RCDATA "NODE_SEA_BLOB" and runs it
 * when the fuse string NODE_SEA_FUSE_<hash>:0 in the binary reads :1. This module, on a buffer holding node.exe:
 *   1. drops the Authenticode signature (it would no longer match; sign the result yourself if you need one),
 *   2. appends a new section ".sbsea" holding a complete resource section: the existing resources (icons, version
 *      info, manifest — their data copied over) plus RCDATA/NODE_SEA_BLOB/0 -> the blob, and points the resource data
 *      directory at it (the whole section: Windows rejects resource data outside the directory's range),
 *   3. flips the fuse and updates the image size and checksum.
 * Nothing in the existing sections moves, so code, relocations and the old resources stay valid.
 */
'use strict';

const FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
const RT_RCDATA = 10, NAME = 'NODE_SEA_BLOB';
const align = (v, a) => Math.ceil(v / a) * a;

function headers(buf) {
  if (buf.readUInt16LE(0) !== 0x5a4d) throw new Error('not a PE file (no MZ header)');
  const pe = buf.readUInt32LE(0x3c);
  if (buf.readUInt32LE(pe) !== 0x4550) throw new Error('not a PE file (no PE signature)');
  const coff = pe + 4, nsec = buf.readUInt16LE(coff + 2), optSize = buf.readUInt16LE(coff + 16), opt = coff + 20;
  const magic = buf.readUInt16LE(opt), plus = magic === 0x20b;
  if (!plus && magic !== 0x10b) throw new Error('unknown optional header');
  const dd = opt + (plus ? 112 : 96), ndd = buf.readUInt32LE(opt + (plus ? 108 : 92));
  if (ndd < 5) throw new Error('too few data directories');
  const sections = [], st = opt + optSize;
  for (let i = 0; i < nsec; i++) {
    const o = st + i * 40;
    sections.push({ o, name: buf.toString('latin1', o, o + 8).replace(/\0+$/, ''), vsize: buf.readUInt32LE(o + 8), va: buf.readUInt32LE(o + 12),
      rawSize: buf.readUInt32LE(o + 16), raw: buf.readUInt32LE(o + 20) });
  }
  return { coff, opt, dd, st, nsec, sections, secAlign: buf.readUInt32LE(opt + 32), fileAlign: buf.readUInt32LE(opt + 36), sizeOfHeaders: buf.readUInt32LE(opt + 60) };
}
function rvaToOff(h, rva) {
  for (const s of h.sections) if (rva >= s.va && rva < s.va + Math.max(s.vsize, s.rawSize)) return s.raw + (rva - s.va);
  throw new Error('RVA outside every section: 0x' + rva.toString(16));
}

/** the resource tree: { chars, time, major, minor, entries: [{ id | name, dir | data: { rva, size, codepage } }] } */
function readResources(buf, h) {
  const base = buf.readUInt32LE(h.dd + 16);
  if (!base) return { chars: 0, time: 0, major: 0, minor: 0, entries: [] };
  const at = rvaToOff(h, base);
  const dir = off => {
    const o = at + off, named = buf.readUInt16LE(o + 12), ids = buf.readUInt16LE(o + 14), d = { chars: buf.readUInt32LE(o), time: buf.readUInt32LE(o + 4), major: buf.readUInt16LE(o + 8), minor: buf.readUInt16LE(o + 10), entries: [] };
    for (let i = 0; i < named + ids; i++) {
      const e = o + 16 + i * 8, n = buf.readUInt32LE(e), t = buf.readUInt32LE(e + 4), ent = {};
      if (n & 0x80000000) { const so = at + (n & 0x7fffffff), len = buf.readUInt16LE(so); ent.name = buf.toString('utf16le', so + 2, so + 2 + len * 2); }
      else ent.id = n;
      if (t & 0x80000000) ent.dir = dir(t & 0x7fffffff);
      else { const de = at + t; ent.data = { rva: buf.readUInt32LE(de), size: buf.readUInt32LE(de + 4), codepage: buf.readUInt32LE(de + 8) }; }
      d.entries.push(ent);
    }
    return d;
  };
  return dir(0);
}
/** entries sorted as Windows expects: named entries first (by name), then ids ascending */
function sortEntries(d) {
  d.entries.sort((a, b) => (a.name != null) !== (b.name != null) ? (a.name != null ? -1 : 1)
    : a.name != null ? (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) : a.id - b.id);
  for (const e of d.entries) if (e.dir) sortEntries(e.dir);
}
/** serialises the tree for a section at RVA sectionRva; blobs (data.bytes) are placed after it */
function writeResources(tree, sectionRva) {
  sortEntries(tree);
  const dirs = [], datas = [], names = [];
  (function walk(d) { dirs.push(d); for (const e of d.entries) { if (e.name != null) names.push(e); if (e.dir) walk(e.dir); else datas.push(e); } })(tree);
  let off = 0;
  for (const d of dirs) { d.off = off; off += 16 + d.entries.length * 8; }
  for (const e of datas) { e.dataOff = off; off += 16; }
  for (const e of names) { e.nameOff = off; off += 2 + e.name.length * 2; }
  off = align(off, 16);
  for (const e of datas) if (e.data.bytes) { e.data.rva = sectionRva + off; e.data.size = e.data.bytes.length; off = align(off + e.data.bytes.length, 16); }
  const out = Buffer.alloc(off);
  for (const d of dirs) {
    out.writeUInt32LE(d.chars, d.off); out.writeUInt32LE(d.time, d.off + 4); out.writeUInt16LE(d.major, d.off + 8); out.writeUInt16LE(d.minor, d.off + 10);
    out.writeUInt16LE(d.entries.filter(e => e.name != null).length, d.off + 12); out.writeUInt16LE(d.entries.filter(e => e.name == null).length, d.off + 14);
    d.entries.forEach((e, i) => {
      const o = d.off + 16 + i * 8;
      out.writeUInt32LE(e.name != null ? (0x80000000 | e.nameOff) >>> 0 : e.id, o);
      out.writeUInt32LE(e.dir ? (0x80000000 | e.dir.off) >>> 0 : e.dataOff, o + 4);
    });
  }
  for (const e of datas) { out.writeUInt32LE(e.data.rva, e.dataOff); out.writeUInt32LE(e.data.size, e.dataOff + 4); out.writeUInt32LE(e.data.codepage || 0, e.dataOff + 8); }
  for (const e of names) { out.writeUInt16LE(e.name.length, e.nameOff); out.write(e.name, e.nameOff + 2, 'utf16le'); }
  for (const e of datas) if (e.data.bytes) e.data.bytes.copy(out, e.data.rva - sectionRva);
  return out;
}
/** PE checksum: 16-bit one's-complement-style sum of the file (checksum field skipped) plus the file length */
function checksum(buf, at) {
  let sum = 0;
  for (let i = 0; i + 1 < buf.length; i += 2) {
    if (i === at || i === at + 2) continue;
    sum += buf.readUInt16LE(i); sum = (sum & 0xffff) + (sum >>> 16);
  }
  if (buf.length & 1) { sum += buf[buf.length - 1]; sum = (sum & 0xffff) + (sum >>> 16); }
  sum = (sum & 0xffff) + (sum >>> 16);
  return (sum + buf.length) >>> 0;
}

/** node.exe bytes + SEA blob -> single executable bytes */
function inject(exe, blob) {
  let buf = Buffer.from(exe);
  let h = headers(buf);
  // 1. the Authenticode signature (security directory: a file offset, normally at the very end)
  const sigOff = buf.readUInt32LE(h.dd + 32), sigSize = buf.readUInt32LE(h.dd + 36);
  if (sigSize) {
    if (sigOff + sigSize !== buf.length) throw new Error('the signature is not at the end of the file: cannot drop it safely');
    buf = buf.subarray(0, sigOff); buf.writeUInt32LE(0, h.dd + 32); buf.writeUInt32LE(0, h.dd + 36);
  }
  // 2. the fuse
  const fuse = Buffer.from(FUSE + ':0', 'latin1'), at = buf.indexOf(fuse);
  if (at < 0) throw new Error(buf.indexOf(Buffer.from(FUSE + ':1', 'latin1')) >= 0 ? 'this binary already holds a SEA blob' : 'no SEA fuse in this binary (Node 20+ needed)');
  if (buf.indexOf(fuse, at + 1) >= 0) throw new Error('the SEA fuse appears more than once');
  buf[at + fuse.length - 1] = 0x31; // '1'
  // 3. room for one more section header
  if (h.st + (h.nsec + 1) * 40 > Math.min(h.sizeOfHeaders, ...h.sections.map(s => s.raw).filter(Boolean)))
    throw new Error('no room for another section header');
  const last = h.sections.reduce((a, s) => s.va > a.va ? s : a);
  const va = align(last.va + Math.max(last.vsize, last.rawSize), h.secAlign);
  const fileEnd = h.sections.reduce((m, s) => Math.max(m, s.raw + s.rawSize), 0);
  if (fileEnd < buf.length) buf = buf.subarray(0, fileEnd); // (no overlay data is expected in node.exe)
  // 4. the resource tree with RCDATA / NODE_SEA_BLOB / 0
  const tree = readResources(buf, h);
  (function copyData(d) { for (const e of d.entries) { if (e.dir) copyData(e.dir); else { const o = rvaToOff(h, e.data.rva); e.data.bytes = Buffer.from(buf.subarray(o, o + e.data.size)); } } })(tree);
  let rc = tree.entries.find(e => e.id === RT_RCDATA);
  if (!rc) { rc = { id: RT_RCDATA, dir: { chars: 0, time: 0, major: 0, minor: 0, entries: [] } }; tree.entries.push(rc); }
  rc.dir.entries = rc.dir.entries.filter(e => e.name !== NAME);
  rc.dir.entries.push({ name: NAME, dir: { chars: 0, time: 0, major: 0, minor: 0, entries: [{ id: 0, data: { bytes: Buffer.from(blob), codepage: 0 } }] } });
  const sec = writeResources(tree, va);
  const raw = align(fileEnd, h.fileAlign), rawSize = align(sec.length, h.fileAlign);
  const out = Buffer.alloc(raw + rawSize);
  buf.copy(out, 0, 0, buf.length); sec.copy(out, raw);
  // 5. headers: the new section, its resource directory, the image size, the checksum
  const o = h.st + h.nsec * 40;
  out.fill(0, o, o + 40); out.write('.sbsea', o, 'latin1');
  out.writeUInt32LE(sec.length, o + 8); out.writeUInt32LE(va, o + 12); out.writeUInt32LE(rawSize, o + 16); out.writeUInt32LE(raw, o + 20);
  out.writeUInt32LE(0x40000040, o + 36); // initialized data, readable
  out.writeUInt16LE(h.nsec + 1, h.coff + 2);
  out.writeUInt32LE(align(va + sec.length, h.secAlign), h.opt + 56);
  out.writeUInt32LE(va, h.dd + 16); out.writeUInt32LE(sec.length, h.dd + 20);
  out.writeUInt32LE(checksum(out, h.opt + 64), h.opt + 64);
  return out;
}
/** reads back the blob of a single executable (for checks) */
function findBlob(exe) {
  const buf = Buffer.from(exe), h = headers(buf), tree = readResources(buf, h);
  const rc = tree.entries.find(e => e.id === RT_RCDATA), named = rc && rc.dir.entries.find(e => e.name === NAME);
  const leaf = named && named.dir.entries[0];
  return leaf ? buf.subarray(rvaToOff(h, leaf.data.rva), rvaToOff(h, leaf.data.rva) + leaf.data.size) : null;
}

module.exports = { inject, findBlob, FUSE, readResources, headers };
