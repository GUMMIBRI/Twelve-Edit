// SPDX-License-Identifier: MIT
// Build the Windows MIDI transport from the current checkout. No MIDI access.
'use strict';
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const out = fs.mkdtempSync(path.join(root, '.bridge-'));
function run(tool, args) {
  const exe = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', tool) : tool;
  execFileSync(exe, args, { cwd: root, stdio: 'inherit', windowsHide: true });
}

try {
  const classes = path.join(out, 'classes');
  fs.mkdirSync(classes);
  run('javac', ['--release', '25', '-encoding', 'UTF-8', '-d', classes, 'ElevenRackBridge.java']);
  const jar = path.join(out, 'ElevenRackBridge.jar');
  run('jar', ['--create', '--file', jar, '--main-class', 'ElevenRackBridge', '-C', classes, '.']);
  fs.renameSync(jar, path.join(root, 'ElevenRackBridge.jar'));
} catch (error) {
  console.error('Bridge build failed. Install JDK 25+ and check JAVA_HOME or PATH.', error.message);
  process.exitCode = 1;
} finally {
  fs.rmSync(out, { recursive: true, force: true });
}
