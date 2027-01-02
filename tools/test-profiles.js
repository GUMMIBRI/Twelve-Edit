// SPDX-License-Identifier: MIT
// Node-only tests. Optional release images are read locally, never modified.
'use strict';
const vm = require('node:vm');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { inspectFile } = require('./firmware-map');
const ctx = vm.createContext({ window: { addEventListener() {} }, appLog() {} });
const run = src => vm.runInContext(src, ctx);
for (const name of ['state', 'protocol', 'twelve-catalog', 'profiles']) {
  run(fs.readFileSync(path.join(__dirname, '../src/js/' + name + '.js'), 'utf8'));
}
const profiles = run('ampProfiles');
const state = () => run('JSON.stringify([AMP_SELECT_LIST,AMP_NAME_MAP,AMP_ID_TO_KEY,AMP_TONE_PARAMS])');
const original = state();
assert.throws(() => profiles.use('unknown'), /Unknown/);
const stock = run('AMP_SELECT_LIST.slice()');
assert.equal(stock.length, 33);
for (const profile of ['six', 'shore', 'six']) {
  profiles.use(profile);
  const rows = run('AMP_SELECT_LIST');
  assert.equal(rows.length, 64);
  for (const key of ['key','id','v0']) assert.equal(new Set(rows.map(a => a[key])).size, 64);
  for (const [i, row] of rows.entries()) {
    const b = Buffer.alloc(8);
    b.write('6dls');
    b.writeUInt32LE(row.id, 4);
    assert.equal(run('decodeAmpKey')(b).key, row.key);
    assert.equal(run('AMP_SELECT_BY_KEY')[row.key], row);
    assert.equal(run('AMP_SELECT_BY_V0')[row.v0], row);
    assert.equal(((row.v0 + 64) & 127) >> 1, i);
    assert.equal(run('AMP_TONE_PARAMS')[row.key], run('AMP_TONE_PARAMS')[row.profileKey]);
  }
  assert.equal(rows[40].name, 'Fourteen');
  assert.equal(rows[43].name, 'Boosted 5153');
  const parts = profiles.sections(profile);
  assert.equal(parts[1].items.length, 64);
  assert.equal(parts[1].items[56][0], 'User 1');
  assert.equal(parts[1].items[63][0], 'User 8');
  assert.equal(parts[2].items.length, profile === 'shore' ? 15 : 7);
  assert.equal(parts.length, profile === 'shore' ? 5 : 3);
  for (const part of parts.slice(2,4)) {
    let next = 0;
    for (const [,range] of part.items) {
      const [lo,hi] = range.split('–').map(Number);
      assert.equal(lo, next);
      next = hi + 1;
    }
    assert.equal(next, 128);
  }
}
profiles.use('stock');
assert.equal(state(), original);
for (const row of stock) {
  assert.equal(run('AMP_SELECT_BY_KEY')[row.key], row);
  assert.equal(run('AMP_SELECT_BY_V0')[row.v0], row);
}
for (const file of process.argv.slice(2)) {
  const map = inspectFile(file);
  const profile = { 'T13.1':'six', 'T14 Shoreline':'shore' }[map.version];
  profiles.use(profile);
  const parts = profiles.sections(profile);
  const expected = map.entries.map(e => [e.label,e.profile,e.id,e.v0]);
  assert.equal(run('JSON.stringify(twelveCatalog.amps)'), JSON.stringify(expected));
  assert.equal(run('JSON.stringify(twelveCatalog.ir)'), JSON.stringify(map.irSlots.map(e => e.name)));
  for (const [part, list] of [[2,map.driveKnob6],[3,map.reverbKnob6]]) {
    if (list) assert.equal(JSON.stringify(parts[part].items),
      JSON.stringify(list.map(e => [e.name, e.min + '–' + e.max])));
  }
  if (map.character) assert.equal(run('JSON.stringify(twelveCatalog.character)'), JSON.stringify(map.character));
  console.log(map.version, 'matches the bundled profile.');
}
console.log('Profile, rig ID, dial, layout and stock restoration tests passed.');
