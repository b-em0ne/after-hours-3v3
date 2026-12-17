// ---------------------------------------------------------------------------
// tools/bump-version.mjs — bump the release version/build in every place that
// must stay in sync (checked by tests/sim.test.mjs):
//
//   node tools/bump-version.mjs <version> <build>
//   e.g. node tools/bump-version.mjs 3.0.1 2026-12-20.1
//
// Updates: package.json, version.json, src/config.js (net.appVersion/net.build),
// sw.js (APP_VERSION/BUILD_ID → new cache name). The build id MUST change on
// every deploy; change the version on app releases. Commit + push afterwards.
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [, , version, build] = process.argv;

if (!version || !build || !/^\d+\.\d+\.\d+$/.test(version) || !/^[A-Za-z0-9._-]+$/.test(build)) {
  console.error('Usage: node tools/bump-version.mjs <version e.g. 3.0.1> <build e.g. 2026-12-20.1>');
  process.exit(1);
}

function edit(rel, fn) {
  const file = path.join(ROOT, rel);
  const before = fs.readFileSync(file, 'utf8');
  const after = fn(before);
  if (after === before) throw new Error(`${rel}: nothing changed — pattern not found?`);
  fs.writeFileSync(file, after);
  console.log(`updated ${rel}`);
}

edit('package.json', (s) => {
  const pkg = JSON.parse(s);
  pkg.version = version;
  return JSON.stringify(pkg, null, 2) + '\n';
});

edit('version.json', () => JSON.stringify({ version, build }, null, 2) + '\n');

edit('src/config.js', (s) => {
  let out = s.replace(/appVersion: '[^']+'/, `appVersion: '${version}'`).replace(/build: '[^']+'/, `build: '${build}'`);
  if (!out.includes(`appVersion: '${version}'`) || !out.includes(`build: '${build}'`)) throw new Error('src/config.js: fields not found');
  return out;
});

edit('sw.js', (s) => {
  let out = s
    .replace(/const APP_VERSION = '[^']+';/, `const APP_VERSION = '${version}';`)
    .replace(/const BUILD_ID = '[^']+';/, `const BUILD_ID = '${build}';`);
  if (!out.includes(`const APP_VERSION = '${version}';`) || !out.includes(`const BUILD_ID = '${build}';`)) throw new Error('sw.js: constants not found');
  return out;
});

console.log(`\nVersion -> ${version} · build -> ${build}. New SW cache: after-hours-3v3-${version}-${build}`);
console.log('Next: npm test   (sync check), commit, push.');
