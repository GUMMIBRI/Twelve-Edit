/*
 * Eleven Edit — offline firmware map tests
 * Copyright (c) 2026 Charles Wardick
 * Copyright (c) 2027 Twelve Rack contributors
 * SPDX-License-Identifier: MIT
 * See LICENSE in the project root for full license text.
 */
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const { inspect, inspectFile, toEditorRows } = require('./firmware-map');

// Exercise the actual menu in a separate JS context. No bridge or renderer.
const context = vm.createContext({ window: { addEventListener() {} }, appLog() {}, Buffer });
for (const file of ['state.js', 'protocol.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js', file), 'utf8'), context);
}
const menu = vm.runInContext('AMP_SELECT_LIST', context);
const original = JSON.stringify(menu);
const controls = vm.runInContext('AMP_TONE_PARAMS', context);
assert.throws(() => inspect(Buffer.alloc(1)), /complete/);
assert.throws(() => inspect(Buffer.alloc(5515026)), /suffix/);
assert.throws(() => inspectFile(__filename), /complete/);
const demo = { entries: [{ profile: 7 }, { profile: 8 }, { profile: 9, v0: 13 }] };
const rows = toEditorRows(demo, menu);
assert.deepEqual(rows.map(r => r.profileKey), ['j45', 'ac_hi', 'black_duo']);
assert.equal(rows[2].v0, 13);
assert.throws(() => toEditorRows(demo, []), /original/);
assert.throws(() => toEditorRows({ entries: [{ profile: 33 }] }, menu), /profile/);
console.log('Menu mapping and rejection tests passed.');

function checkRanges(ranges, count) {
  assert.equal(ranges.length, count);
  for (let value = 0; value < 128; value++) {
    const matches = ranges.filter(r => r.min <= value && r.max >= value);
    assert.deepEqual(matches, [ranges[Math.floor(value * count / 128)]]);
  }
}

for (const file of process.argv.slice(2)) {
  const bytes = fs.readFileSync(file);
  const copy = Buffer.from(bytes);
  const map = inspect(bytes);
  assert.deepEqual(bytes, copy);
  assert.deepEqual(inspectFile(file), map);
  assert.doesNotMatch(JSON.stringify(map), /rackId|[a-f0-9]{32}/i);
  copy[10241] ^= 1;
  assert.throws(() => inspect(copy), /checksum/);
  assert.throws(() => inspect(bytes.subarray(1)), /complete/);

  const mapped = toEditorRows(map, menu);
  assert.equal(mapped.length, map.count);
  assert.equal(new Set(mapped.map(r => r.v0)).size, map.count);
  if (map.expanded) assert.equal(new Set(mapped.map(r => r.id)).size, map.count);
  mapped.forEach((row, i) => {
    assert.equal(row.slot, i + 1);
    assert.ok(controls[row.profileKey].knobs.length);
    if (map.expanded) assert.equal(((row.v0 + 64) & 127) * map.count >> 7, i);
  });
  if (map.irSlots) {
    assert.equal(map.count, 64);
    assert.equal(map.irSlots.length, 64);
    assert.equal(map.irSlots.filter(slot => slot.user).length, 8);
    assert.equal(map.irSlots[63].name, 'User 8');
    checkRanges(map.driveKnob6, map.version === 'T14 Shoreline' ? 15 : 7);
    assert.equal(map.driveKnob6[6].name, 'Ring VI');
  }
  if (map.version === 'T14 Shoreline') {
    assert.equal(mapped[40].label, 'Fourteen');
    assert.equal(mapped[43].label, 'Boosted 5153');
    assert.equal(map.driveKnob6[14].name, 'Chisel');
    checkRanges(map.reverbKnob6, 11);
    assert.equal(map.reverbKnob6[10].name, 'Cloud');
    assert.equal(map.character.length, 5);
  }
  console.log(map.version, map.count, 'amp profiles passed.');
}
assert.equal(JSON.stringify(menu), original);
