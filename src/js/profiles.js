// SPDX-License-Identifier: MIT
// Eleven Edit · optional Twelve Rack profiles. No firmware or USB access.
'use strict';
const ampProfiles = (() => {
  const stock = AMP_SELECT_LIST.slice();
  const ids = { ...AMP_ID_TO_KEY };
  const names = { ...AMP_NAME_MAP };
  const physical = stock.slice().sort((a, b) => ((a.v0 + 64) & 127) - ((b.v0 + 64) & 127));
  const labels = { stock: 'Stock', six: 'T13.1', shore: 'T14 Shoreline' };
  let active = 'stock';

  function rows(profile) {
    if (profile === 'stock') return stock.slice();
    if (profile !== 'six' && profile !== 'shore') throw Error('Unknown amp profile');
    return twelveCatalog.amps.map(([name, base, id, v0], index) => {
      const family = physical[base];
      if (!family || !AMP_TONE_PARAMS[family.key]?.knobs.length ||
          ((v0 + 64) % 128 * 64 >> 7) !== index ||
          (index < 33 && ids[id] !== family.key)) throw Error('Incompatible amp table');
      // Keep the original keys for stock graphics and knob preferences. Each
      // additional voice needs its own drawer even if its layout is shared.
      const key = index < 33 ? family.key : 'twelve_' + (index + 1);
      return { key, name, id, v0, profileKey: family.key,
        label: String(index + 1).padStart(2, '0') + '  ' + name };
    });
  }

  function use(profile) {
    const menu = rows(profile);
    for (const row of AMP_SELECT_LIST) {
      if (row.profileKey && row.key !== row.profileKey) delete AMP_TONE_PARAMS[row.key];
    }
    for (const table of [AMP_SELECT_BY_V0, AMP_SELECT_BY_KEY, AMP_ID_TO_KEY, AMP_NAME_MAP]) {
      for (const key of Object.keys(table)) delete table[key];
    }
    Object.assign(AMP_ID_TO_KEY, ids);
    Object.assign(AMP_NAME_MAP, names);
    AMP_SELECT_LIST.splice(0, AMP_SELECT_LIST.length, ...menu);
    for (const row of menu) {
      if (row.profileKey) {
        AMP_ID_TO_KEY[row.id] = row.key;
        AMP_NAME_MAP[row.key] = row.name;
        AMP_TONE_PARAMS[row.key] = AMP_TONE_PARAMS[row.profileKey];
      }
      AMP_SELECT_BY_KEY[row.key] = AMP_SELECT_BY_V0[row.v0] = row;
    }
    active = profile;
  }

  function sections(profile) {
    const section = (heading, hint, items) => ({ heading, hint, items });
    const ranges = list => {
      const edge = i => Math.ceil(i * 128 / list.length);
      return list.map((name, i) => [name, edge(i) + '–' + (edge(i+1) - 1)]);
    };
    const parts = [section('Amp models', 'Choose an amp from Amp Model.',
      rows(profile).map((r, i) => [r.name || r.label, profile === 'stock' ? '' : String(i+1)]))];
    if (profile === 'stock') return parts;
    parts.push(section('Cabinet IRs', 'Select IR on CAB, then turn the name knob. User names live on the rack.',
      twelveCatalog.ir.map((name, i) => [name, String(i+1)])));
    parts.push(section('Drives', 'DIST → White Boost → Controls → knob 6',
      ranges(twelveCatalog.drives.slice(0, profile === 'six' ? 7 : 15))));
    if (profile === 'shore') {
      parts.push(section('C-Verb', 'REVERB → Eleven SR → Controls → knob 6. Mix is knob 2 on page 1.',
        ranges(twelveCatalog.reverb)));
      parts.push(section('Character', 'C-Verb → page 2 → knob 2',
        twelveCatalog.character.map(name => [name, ''])));
    }
    return parts;
  }
  return { use, sections, labels, get active() { return active; } };
})();

let resetAmpProfile = () => {};

function initAmpProfiles(select, placeholder) {
  const el = id => document.getElementById(id);
  const choice = el('amp-profile'), apply = el('profile-apply'), note = el('profile-note');
  const guide = el('panel-guide'), search = el('profile-search');
  function paintMenu() {
    select.replaceChildren(placeholder, ...AMP_SELECT_LIST.map(a => new Option(a.label, a.key)));
    select.value = '';
    el('amp-model-label').textContent = ampProfiles.active === 'stock'
      ? 'Amp Model' : 'Amp Model · ' + ampProfiles.labels[ampProfiles.active];
  }
  function explain() {
    apply.disabled = choice.value === ampProfiles.active;
    note.textContent = ampProfiles.labels[ampProfiles.active] + ' active. ' +
      (apply.disabled ? 'Disconnecting restores the stock profile.' :
        'Check the installed firmware first. A mismatched profile can select a different amp.');
  }
  function change(profile) {
    ampProfiles.use(profile);
    ampChangeReqSeq++;
    clearBlockModelState(SLOT_AMP);
    ampPatchLoadSnapshot = {};
    currentAmpKey = currentAmpName = null;
    select.disabled = true;
    choice.value = profile;
    paintMenu();
    explain();
  }
  resetAmpProfile = () => {
    if (ampProfiles.active !== 'stock') change('stock');
  };
  choice.onchange = explain;
  apply.onclick = () => {
    if (!bridgeMidiReady || !firmwareOk || currentParamHi < 0 ||
        (choice.value !== 'stock' && firmwareVersionSeen !== '0157')) {
      note.textContent = 'Connect the matching rack first. Twelve Rack requires build 0157.';
      return;
    }
    if (scanInProgress || exportInProgress || patchNameScanInProgress || navPaintDeferred) {
      note.textContent = 'Finish the current rig operation first.';
      return;
    }
    change(choice.value);
    setCurrentAmp(null);
    // Query the actual selector. Never translate the last index across maps.
    if (!sendHex(ampParamQuery(currentParamHi, 0x0F))) {
      resetAmpProfile();
      note.textContent = 'Rack unavailable. Reconnect and try again.';
    }
  };
  function renderGuide() {
    const target = el('profile-results');
    const term = search.value.trim().toLowerCase();
    target.replaceChildren();
    for (const { heading, hint, items } of ampProfiles.sections(choice.value)) {
      const matches = items.filter(([name, range]) =>
        (heading + ' ' + name + ' ' + range).toLowerCase().includes(term));
      if (!matches.length) continue;
      const title = document.createElement('h3'), tip = document.createElement('p');
      title.textContent = heading;
      tip.textContent = hint;
      const list = document.createElement('ul');
      for (const [name, range] of matches) {
        const li = document.createElement('li'), value = document.createElement('span');
        value.textContent = range;
        li.append(name, value);
        list.append(li);
      }
      target.append(title, tip, list);
    }
    if (!target.childElementCount) target.textContent = 'No matching sounds.';
    target.scrollTop = 0;
  }
  el('profile-guide').onclick = () => {
    search.value = '';
    el('profile-title').textContent = ampProfiles.labels[choice.value] + ' · Panel guide';
    renderGuide();
    guide.showModal();
    search.focus();
  };
  search.oninput = renderGuide;
  paintMenu();
  explain();
}
