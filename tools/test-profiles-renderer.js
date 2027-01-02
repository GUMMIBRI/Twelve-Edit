// SPDX-License-Identifier: MIT
// Run with Electron in a separate, hidden renderer. No app main, preload,
// MIDI bridge, rack, persistent preferences or network connections.
'use strict';
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
async function exercise() {
  const el = id => document.getElementById(id);
  const check = (condition, msg) => { if (!condition) throw Error(msg); };
  for (let i=0; i<100 && !el('amp-select').options.length; i++) await sleep(30);
  const menu = el('amp-select'), choice = el('amp-profile');
  const apply = el('profile-apply'), guide = el('panel-guide');
  check(menu.options.length === 34, 'stock menu');
  const sent = [];
  sendHex = s => { sent.push(s); return true; };
  const choose = name => {
    choice.value = name;
    choice.dispatchEvent(new Event('change'));
    apply.click();
  };
  choose('shore');
  check(!sent.length && ampProfiles.active === 'stock', 'ignore disconnected changes');
  bridgeMidiReady = firmwareOk = true;
  currentParamHi = 17;
  firmwareVersionSeen = '0153';
  choose('six');
  check(!sent.length && ampProfiles.active === 'stock', 'wrong rack revision');
  firmwareVersionSeen = '0157';
  choose('shore');
  check(menu.options.length === 65 && menu.disabled, 'pending query');
  check(sent.length === 1 && sent[0] === 'F0 13 0B 0F 01 11 11 0F F7', 'read only');
  routeAmpBlockParam(15, 23, 87);
  check(!menu.disabled && menu.selectedOptions[0].text.includes('Boosted 5153'), 'amp echo');
  await sleep(320);
  check(sent.every(s => !s.startsWith('F0 13 0B 0F 00')), 'no writes on activation');
  el('profile-guide').click();
  check(guide.open && guide.textContent.includes('User 8') && guide.textContent.includes('Chisel'), 'guide');
  const search = el('profile-search');
  search.value = 'cloud';
  search.dispatchEvent(new Event('input'));
  check(guide.querySelectorAll('li').length === 1 && guide.textContent.includes('Cloud'), 'filter');
  guide.close();
  menu.value = 'twelve_41';
  menu.dispatchEvent(new Event('change'));
  await sleep(250);
  const hex = AMP_SELECT_LIST[40].v0.toString(16).padStart(2,'0').toUpperCase();
  check(sent.includes('F0 13 0B 0F 00 11 11 0F ' + hex + ' 00 00 00 00 F7'), 'Fourteen selection');
  menu.value = 'twelve_64';
  menu.dispatchEvent(new Event('change'));
  const before = sent.length;
  choose('six');
  await sleep(200);
  check(sent.slice(before).every(s => s.startsWith('F0 13 0B 0F 01')), 'discard pending write');
  el('profile-guide').click();
  check(!guide.textContent.includes('Chisel') && !guide.textContent.includes('Cloud'), 'T13.1 limits');
  guide.close();
  choose('stock');
  check(menu.options.length === 34 && !AMP_SELECT_BY_KEY.twelve_64, 'manual stock restore');
  choose('shore');
  routeAmpBlockParam(15, AMP_SELECT_LIST[63].v0, 0);
  check(menu.value === 'twelve_64', 'last amp feedback');
  handleBridgeMsg({type:'disconnected'});
  check(menu.options.length === 34 && menu.disabled && choice.value === 'stock', 'disconnect');
  return 'Passed stock, disconnected, firmware, activation, amp read/write, guide and reset checks.';
}
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show:false, webPreferences: { partition:'test-profiles', backgroundThrottling:false } });
  const wc = win.webContents;
  wc.session.webRequest.onBeforeRequest((event, next) => next({ cancel: !/^(file|data):/.test(event.url) }));
  const root = process.argv.includes('--packaged') ? '../dist/win-unpacked/resources/app.asar' : '..';
  await win.loadFile(path.join(__dirname, root, 'src/index.html'));
  await wc.executeJavaScript('window.initMIDI = async function () {}; void 0');
  console.log(await wc.executeJavaScript('(' + exercise.toString() + ')()'));
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
