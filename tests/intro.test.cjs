const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');

test('main template and Pages artifact pass the released intro regression', () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'hackone-intro-'));
  try {
    fs.mkdirSync(path.join(fixture, 'tablet'));
    fs.copyFileSync(path.join(root, 'app/app_template.html'), path.join(fixture, 'tablet/index.html'));
    fs.copyFileSync(path.join(root, 'product/index.html'), path.join(fixture, '拼豆图纸工具.html'));
    const result = spawnSync(process.execPath, [path.join(root, 'apk/tools/verify-intro.js'), fixture], {
      encoding: 'utf8', timeout: 10000
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const summary = /Intro regression: (\d+)\/(\d+) checks passed/.exec(result.stdout);
    assert.ok(summary, result.stdout);
    assert.equal(summary[1], summary[2]);
    assert.ok(Number(summary[2]) >= 85, 'intro behavior checks must run for both pages');
  } finally {
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});

test('both APK filenames contain the current tablet page', () => {
  const result = spawnSync(process.env.PYTHON || 'python3', ['-c', `
from pathlib import Path
from zipfile import ZipFile
root = Path('apk')
page = (root / 'tablet/index.html').read_bytes()
packages = [root / 'dist/pindou-tablet.apk', root / 'dist/拼豆图纸-平板.apk']
assert packages[0].read_bytes() == packages[1].read_bytes(), 'APK copies differ'
for package in packages:
    with ZipFile(package) as archive:
        assert archive.testzip() is None, f'{package}: corrupt ZIP entry'
        assert archive.read('assets/www/index.html') == page, f'{package}: stale embedded HTML'
`], { cwd: root, encoding: 'utf8', timeout: 10000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
