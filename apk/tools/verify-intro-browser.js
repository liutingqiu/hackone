// Requires an existing Playwright install; PLAYWRIGHT_MODULE can point to it.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const out = path.join(root, 'dist', 'intro-smoke');
fs.mkdirSync(out, { recursive:true });

// Observe the actual rendered frames in the served response only.
function observe(html) {
  const anchor = '    drawRipples(dt);';
  assert.equal(html.split(anchor).length, 2);
  return html.replace(anchor, `
    window.__introFrames.push({ mode:mode, boxes:window.__introBoxes.slice(),
      active:blocks.filter(function(B){ return B.worker && B.att; }).map(function(B){
        return { x:B.x, y:B.y, w:B.w, h:B.h, s:B.s, dur:B.dur,
          cx:B.worker.x, cy:B.worker.y, clip:B.el.style.clipPath };
      }) });
` + anchor);
}
const server = http.createServer((req, res) => {
  const file = decodeURIComponent(req.url.split('?')[0]).slice(1);
  if (!['tablet/index.html', '拼豆图纸工具.html'].includes(file)) { res.writeHead(204); res.end(); return; }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(observe(fs.readFileSync(path.join(root, file), 'utf8')));
});

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  const results = [];
  try {
    browser = await chromium.launch({ headless:true, executablePath:process.env.BROWSER_EXECUTABLE });
    const cases = [
      ['tablet/index.html', 1280, 800], ['tablet/index.html', 1024, 768],
      ['tablet/index.html', 700, 1000], ['拼豆图纸工具.html', 1280, 800]
    ];
    for (const [file, width, height] of cases) {
      const page = await browser.newPage({ viewport:{width,height}, hasTouch:true });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.clock.install();
      await page.addInitScript(() => {
        window.__introFrames = []; window.__introBoxes = [];
        const proto = CanvasRenderingContext2D.prototype;
        const clear = proto.clearRect, stroke = proto.strokeRect;
        proto.clearRect = function(...args) {
          if (this.canvas.id === 'introFx') window.__introBoxes = [];
          return clear.apply(this, args);
        };
        proto.strokeRect = function(x,y,w,h) {
          if (this.canvas.id === 'introFx') window.__introBoxes.push({x,y,w,h});
          return stroke.call(this,x,y,w,h);
        };
      });
      await page.goto(`http://127.0.0.1:${server.address().port}/${encodeURI(file)}`, { waitUntil:'load' });
      await page.clock.runFor(2800);
      const name = `${file.startsWith('tablet') ? 'tablet' : 'web'}-${width}x${height}`;
      await page.screenshot({ path:path.join(out, `${name}-selecting.png`) });
      await page.clock.runFor(4000);
      const frames = await page.evaluate(() => window.__introFrames);
      let samples = 0;
      for (const frame of frames) for (const B of frame.active) {
        if (B.s <= 0 || B.s >= B.dur*0.85) continue;
        samples++;
        const clip = /^inset\(0(?:px)? ([\d.]+)% ([\d.]+)% 0(?:px)?\)$/.exec(B.clip);
        assert.ok(clip, `${name}: two-axis reveal missing: ${B.clip}`);
        assert.ok(Math.abs(B.x+B.w*(1-Number(clip[1])/100)-B.cx) < 0.2, `${name}: reveal/cursor x mismatch`);
        assert.ok(Math.abs(B.y+B.h*(1-Number(clip[2])/100)-B.cy) < 0.2, `${name}: reveal/cursor y mismatch`);
        if (B.cx-B.x >= 1 && B.cy-B.y >= 1) assert.ok(frame.boxes.some(box =>
          box.x === Math.round(B.x)+0.5 && box.y === Math.round(B.y)+0.5 &&
          box.w === Math.round(B.cx-B.x) && box.h === Math.round(B.cy-B.y)
        ), `${name}: rendered selection does not end at cursor`);
      }
      assert.ok(samples > 10, `${name}: insufficient selection frames`);
      async function clean() {
        const state = await page.evaluate(() => ({
          active:document.documentElement.classList.contains('intro-on'),
          hidden:document.querySelectorAll('[data-intro-hidden]').length,
          clipped:[...document.querySelectorAll('#app, #app *')].filter(el => el.style.clipPath).length
        }));
        assert.deepEqual(state, {active:false, hidden:0, clipped:0});
      }
      await clean();
      if (file.startsWith('tablet') && width === 1280) {
        await page.evaluate(() => window.__playIntro());
        await page.clock.runFor(2500);
        await page.keyboard.press('Escape');
        await clean();
        await page.evaluate(() => window.__playIntro());
        await page.clock.runFor(7000);
        await clean();
        await page.clock.resume();
        await page.locator('#newGo').click();
        await page.locator('#grid').waitFor({ state:'visible' });
        await page.locator('#tools button[data-t="pencil"]').click();
        await page.locator('#paintSw').click();
        await page.locator('#palGrid .chip').first().click();
        const before = await page.locator('#useTotal').textContent();
        const grid = await page.locator('#grid').boundingBox();
        assert.ok(grid && grid.width > 0);
        await page.touchscreen.tap(grid.x+grid.width/2, grid.y+grid.height/2);
        await page.waitForFunction(value => document.getElementById('useTotal').textContent !== value, before, { timeout:3000 });
        assert.notEqual(await page.locator('#useTotal').textContent(), before, 'touch drawing failed after intro');
      }
      assert.deepEqual(errors, [], `${name}: page errors`);
      await page.screenshot({ path:path.join(out, `${name}-finished.png`) });
      results.push({ name, selectionSamples:samples, pageErrors:errors.length, passed:true });
      console.log(`PASS ${name}: ${samples} selection frames, completion/cleanup OK`);
      await page.close();
    }
    fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify(results,null,2));
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
