/*
 * Eleven Edit — offline firmware map adapted from Twelve Edit
 * Copyright (c) 2026 Charles Wardick
 * Copyright (c) 2027 Twelve Rack contributors
 * SPDX-License-Identifier: MIT
 * See LICENSE in the project root for full license text.
 */
'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');

const STANDARD = 5515026;
const WITH_USER_IR = 5649186;
const STOCK_SHA = '6aedddeb98615c3312174559c19d384252c625408461ef1ab4d8ef53f7489473';

// Hash the two validated payloads with the rack-specific fields normalized.
// A shared USB revision is insufficient to infer pedal or reverb controls.
const RELEASES = new Map([
  ['6520ba34a13a8c5c27c8ccbe72dd8e4287ab7fa0a874c68defa6c0182dce5320', 'T13.1'],
  ['5e8cd3bb213a719fa6f08d8777fb71eb6dfbd11ea2dc6fba49178ec08cc45df6', 'T14 Shoreline']
]);
const sha256 = (...parts) => {
  const hash = crypto.createHash('sha256');
  for (const part of parts) hash.update(part);
  return hash.digest('hex');
};

const crcTable = Uint32Array.from({length: 256}, (_, x) => {
  for (let i = 0; i < 8; i++) x = (x >>> 1) ^ ((x & 1) ? 0xedb88320 : 0);
  return x >>> 0;
});

function crc(bytes, start = 0, end = bytes.length, seed = 0xffffffff) {
  for (let p = start; p < end; p++) seed = (seed >>> 8) ^ crcTable[(seed ^ bytes[p]) & 255];
  return seed >>> 0;
}

function check(ok, msg) {
  if (!ok) throw Error(msg);
}

function view(bytes) {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  return {
    u: p => d.getUint32(p, true),
    h: p => d.getUint16(p, true),
    s: p => d.getInt32(p, true)
  };
}

function inspect(b) {
  check(b instanceof Uint8Array && [STANDARD, WITH_USER_IR].includes(b.length),
    'Expected a complete Eleven Rack DFU.');
  const {u, h} = view(b), end = b.length - 18;
  const nand = b.length === WITH_USER_IR;
  const generic = nand && h(end+8) === 272;
  check(h(end) === 0xb811 && h(end+2) === (nand ? 0x2002 : 0x2001) &&
    h(end+4) === 0xb011 && h(end+6) === 0xdba &&
    (generic || h(end+8) === 256) && u(end+10) === 0x12444655, 'Unknown DFU suffix.');
  check(crc(b) === 0, 'The DFU checksum failed.');

  const arm = new Uint8Array(nand ? 193536 : 189440);
  const dsp = new Uint8Array(nand ? 5411840 : 5282816);
  const dest = [arm, dsp], next = [0, 0];
  for (let p = 0; p < end; p += 1032) {
    const i = h(p+6), off = u(p);
    check(i < 2 && off === next[i] && h(p+4) === 1024 && off + 1024 <= dest[i].length,
      'Invalid DFU record.');
    dest[i].set(b.subarray(p+8, p+1032), off);
    next[i] += 1024;
  }

  const a = view(arm), n = a.u(8);
  check(next.every((x, i) => x === dest[i].length) && a.u(0) === 0xb0110dba &&
    n <= arm.length && n >= 0x2e030 && crc(arm, 0, n) === 0 &&
    !arm.subarray(n).some(Boolean), 'Invalid controller.');
  const ram = readDsp(dsp, nand ? 33 : 14);
  const count = arm[0x6b9a], table = a.u(0x506c) - 0x48000;
  check([33, 40, 64].includes(count) && table >= 0x205c4 && table + count*4 <= n-4 &&
    [0x59a4, 0x5f58, 0x6f14].every(pos => a.u(pos) === table + 0x48000),
    'Unsupported amp table.');
  const entries = Array.from({length: count}, (_, i) => {
    const pos = a.u(table + 4*i) - 0x48000;
    check(pos >= 0x20648 && pos < n-4, 'Invalid amp name pointer.');
    const text = arm.subarray(pos, Math.min(n-4, pos+64)), len = text.indexOf(0);
    check(len > 0 && text.subarray(0, len).every(c => c >= 32 && c < 127), 'Invalid amp name.');
    return { slot: i+1, label: String.fromCharCode(...text.subarray(0, len)), profile: i };
  });

  if (count === 33) {
    check(!nand && sha256(b) === STOCK_SHA, 'Unknown stock image.');
    check(table === 0x205c4 && arm[0x8f22] === 33, 'Unsupported stock layout.');
    return { version: 'Stock 2.0.1', count, entries, expanded: false };
  }
  addProfiles(arm, ram, entries);
  const result = { count, entries, expanded: true };
  if (!nand) return { ...result, version: 'Expanded ' + count };
  check(count === 64 && n === 0x2f368, 'Unknown User IR layout.');
  return { ...result, ...readExtensions(Buffer.from(arm), Buffer.from(dsp), generic) };
}

function readDsp(dsp, sections) {
  const d = view(dsp);
  check(!d.u(0) && d.u(4) === 0x58535903, 'Missing DSP header.');
  let p = 8, ram;
  for (let i = 0; i < sections; i++) {
    check(p+12 <= dsp.length, 'Truncated DSP section.');
    const size = d.u(p+8), q = p+12+size;
    check(d.u(p) === 0x58535901 && size > 0 && q+12 <= dsp.length &&
      d.u(q) === 0x58535902 && d.s(q+8) === -24-size &&
      crc(dsp, p+4, q, 0) === d.u(q+4), 'Invalid DSP section.');
    if (i === 10) ram = dsp.subarray(p+12, q);
    p = q+12;
  }
  check(p+8 <= dsp.length && d.u(p) === 0x58535906 &&
    !dsp.subarray(p+8).some(Boolean), 'Invalid DSP end.');
  return ram;
}

function addProfiles(arm, ram, entries) {
  const a = view(arm), n = a.u(8), count = entries.length;
  check([0x8f22, 0x992c, 0xb33a, 0xb4a4, 0xc900, 0xc914, 0xc95a, 0xc96c, 0xc9c8]
    .every(x => arm[x] === count), 'Missing expanded amp selector.');

  // Decode the controller's Thumb BL targets to locate its profile and feedback maps.
  function map(offset, skip, first) {
    const x = a.h(offset), y = a.h(offset+2);
    check((x & 0xf800) === 0xf000 && (y & 0xf800) === 0xf800, 'Unknown control routing.');
    const delta = (((x & 2047) << 12) | ((y & 2047) << 1)) << 9 >> 9;
    const start = offset + 4 + delta;
    check(start >= 0x2e02c && start + skip + count <= n-4 && a.h(start) === first,
      'Unknown control table.');
    return arm.subarray(start+skip, start+skip+count);
  }

  const profiles = map(0x11db4, 24, 0xb401);
  for (const copy of [map(0x12110, 24, 0xb401), map(0x1295c, 24, 0xb401),
      map(0x110dc, 16, 0x2b00 | count), map(0x12850, 24, 0x4804)]) {
    check(profiles.every((v, i) => v === copy[i] && v < 33), 'Inconsistent amp control profiles.');
  }
  const feedback = map(0xc916, 16, 0x2800 | count), other = map(0xc970, 16, 0x2800 | count);
  check(feedback.every((v, i) => v < 128 && v === other[i] && (v*count >> 7) === i),
    'Inconsistent amp selection.');

  // Section 10 stores model rows, name pointers, then key/index pairs.
  // Assemble the 4096-byte pages by destination rather than by file order.
  const keyOffset = count * (1304+4), pageCount = Math.ceil((keyOffset+8*count)/4096);
  check(ram.length >= 320*4104, 'Truncated amp data.');
  const r = view(ram), body = new Uint8Array(4096*pageCount), pages = new Set();
  for (let page = 288; page < 320; page++) {
    const pos = page*4104, address = r.u(pos+4) - 0x8013ace0;
    if (address < 0 || address >= body.length) continue;
    check(r.u(pos) === 4096 && address % 4096 === 0 && !pages.has(address), 'Invalid amp data pages.');
    pages.add(address);
    body.set(ram.subarray(pos+8, pos+4104), address);
  }
  check(pages.size === pageCount, 'Incomplete amp data.');
  const keySet = new Set(), mem = view(body);
  entries.forEach((e, i) => {
    const k = keyOffset + 8*i;
    e.id = mem.u(k);
    e.profile = profiles[i];
    e.v0 = (feedback[i]+64) & 127;
    check(mem.u(k+4) === i && !keySet.has(e.id), 'Invalid rig ID table.');
    keySet.add(e.id);
  });
}

// Work only on scratch copies. Identity fields are never included in the map.
function readExtensions(arm, dsp, generic) {
  const marker = 'eeeeeeeeeeee4eeeaeeeeeeeeeeeeeee';
  const id = dsp.toString('hex', 5332808, 5332824);
  function label(hex) {
    const uuid = hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
    return Buffer.from(uuid.slice(0, 19) + '\0' + uuid.slice(19) + '\0');
  }
  check(/^[a-f0-9]{12}4...[89ab].{15}$/.test(id) && generic === (id === marker) &&
    label(id).equals(arm.subarray(0x2f2f0, 0x2f316)), 'Controller and DSP identities disagree.');
  label(marker).copy(arm, 0x2f2f0);
  Buffer.from(marker, 'hex').copy(dsp, 5332808);
  arm.writeUInt32LE(crc(arm, 0, 0x2f364), 0x2f364);
  dsp.writeUInt32LE(crc(dsp, 5326608, 5332824, 0), 5332828);
  const version = RELEASES.get(sha256(arm, dsp));
  check(version, 'Unrecognized User IR firmware.');

  const irSlots = Array.from({length: 64}, (_, i) => ({
    slot: i + 1,
    user: i >= 56,
    name: i >= 56 ? 'User ' + (i - 55) :
      arm.toString('ascii', 0x2c684 + 10*i, 0x2c684 + 10*(i+1)).split('\0')[0].trim()
  }));

  const drives = ['White Boost'];
  function nameAt(offset) {
    const start = arm.readUInt32LE(offset) - 0x48000;
    const end = arm.indexOf(0, start);
    check(start >= 0 && end > start && end - start < 64, 'Invalid drive name.');
    return arm.toString('ascii', start, end);
  }
  for (let i = 0; i < 5; i++) drives.push(nameAt(0x206c4 + 4*(67+i)));
  drives.push('Ring VI');
  if (version === 'T14 Shoreline') {
    for (let i = 6; i < 14; i++) drives.push(nameAt(0x2ead8 + 4*i));
  }
  const result = { version, irSlots, driveKnob6: ranges(drives) };
  if (version === 'T14 Shoreline') {
    result.reverbKnob6 = ranges(['Eleven SR', 'Room', 'Plate', 'Hall', 'Cave',
      'Studio 111', 'Bright', 'Dark', 'Silo', 'Surf', 'Cloud']);
    result.character = ['Off', 'Warm', 'Vintage', 'Lush', 'Air'];
  }
  return result;
}

function ranges(names) {
  const edge = i => Math.ceil(i * 128 / names.length);
  return names.map((name, i) => ({ name, min: edge(i), max: edge(i+1) - 1 }));
}

// Optional bridge to Eleven Edit's AMP_SELECT_LIST. The menu is sorted by
// year in places, while control profiles use the physical selector order.
function toEditorRows(map, stockMenu) {
  const family = [...stockMenu].sort((a, b) => ((a.v0 + 64) & 127) - ((b.v0 + 64) & 127));
  check(family.length === 33 && new Set(family.map(a => a.v0)).size === 33,
    'Expected the original Eleven Edit amp selector.');
  return map.entries.map(entry => {
    const base = family[entry.profile];
    check(base, 'Unknown control profile.');
    return { ...entry, profileKey: base.key, v0: entry.v0 ?? base.v0 };
  });
}

function inspectFile(file) {
  const stat = fs.statSync(file);
  check(stat.isFile() && [STANDARD, WITH_USER_IR].includes(stat.size),
    'Expected a complete Eleven Rack DFU.');
  return inspect(fs.readFileSync(file));
}

module.exports = { inspect, inspectFile, toEditorRows };

if (require.main === module) {
  try {
    check(process.argv.length === 3, 'Usage: node tools/firmware-map.js FILE.dfu');
    console.log(JSON.stringify(inspectFile(process.argv[2]), null, 2));
  } catch (err) {
    console.error(err.code ? 'Cannot read the selected file.' : err.message);
    process.exitCode = 1;
  }
}
