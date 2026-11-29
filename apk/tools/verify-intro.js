// Run: node tools/verify-intro.js [version-directory]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
let failures = 0;
let checks = 0;
const sources = [];
function check(label, fn) {
  checks++;
  try { fn(); }
  catch (error) { failures++; console.error(`FAIL ${label}: ${error.message}`); }
}
function near(actual, expected, label, tolerance = 0.001) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} != ${expected}`);
}

for (const file of ['tablet/index.html', '拼豆图纸工具.html']) {
  const html = fs.readFileSync(path.join(root, file), 'utf8');
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
    .filter(match => !/^<script\b[^>]*type=["']application\/json["']/i.test(match[0]));
  scripts.forEach((match, i) => check(`${file} script ${i} syntax`, () => new vm.Script(match[1])));
  const source = scripts.find(match => match[1].includes('function stepBuild(T, now, dt)'))?.[1].replace(/\r\n/g, '\n');
  assert.ok(source, `${file}: intro script not found`);
  sources.push(source);
  const boxes = [];
  const noop = () => {};
  const canvasContext = new Proxy({
    strokeRect: (x, y, w, h) => boxes.push({ x, y, w, h }),
    measureText: () => ({ width: 20 })
  }, { get: (object, key) => key in object ? object[key] : noop });
  const element = { style: {}, getContext: () => canvasContext };
  const sandbox = {
    document: { documentElement: {}, getElementById: () => element, readyState: 'loading', addEventListener: noop },
    window: {}, console
  };
  const end = source.lastIndexOf('})();');
  assert.ok(end > 0);
  vm.runInNewContext(source.slice(0, end) + `
    window.introTest = {
      defs: DEFS, pose: pose, applyBlock: applyBlock,
      render: function(B) {
        var w = { x:0, y:0, a:1, nm:1, col:BLUE, f:0, job:B, home:[0,0] };
        B.worker = w; B.att = true;
        blocks = [B]; workers = [w]; crowd = []; all = [w]; modeStart = 0;
        stepBuild(1, 1000, 0);
      }
    };
  ` + source.slice(end), sandbox);
  const api = sandbox.window.introTest;
  check(`${file} all components use diagonal selection`, () => {
    assert.ok(api.defs.every(def => def.type === 'draw'), 'pop/slide components bypass diagonal selection');
  });
  for (const geometry of [{ x:10, y:20, w:280, h:160 }, { x:0, y:0, w:1024, h:32 }]) {
    for (const fraction of [0, 0.1, 0.3, 0.5, 0.7, 0.85, 1]) {
      const B = { ...geometry, type:'draw', dur:0.44, s:0.44*fraction, el:{style:{}}, label:'Panel' };
      const P = api.pose(B, B.s);
      check(`${file} diagonal pose ${geometry.w}/${fraction}`, () => {
        const u = Math.min(1, fraction / 0.85);
        const progress = u < 0.5 ? 4*u*u*u : 1 - Math.pow(-2*u+2, 3)/2;
        near(P.x, B.x + B.w*progress, 'cursor x');
        near(P.y, B.y + B.h*progress, 'cursor y');
      });
      api.applyBlock(B);
      check(`${file} reveal follows both cursor axes ${geometry.w}/${fraction}`, () => {
        if (!fraction) {
          assert.equal(B.el.style.opacity, '0', 'content must stay hidden before dragging');
          return;
        }
        assert.equal(B.el.style.opacity, '1');
        if (fraction >= 0.85) {
          assert.equal(B.el.style.clipPath, '', 'completed selection must remove clipping');
          return;
        }
        const clip = /^inset\(0 ([\d.]+)% ([\d.]+)% 0\)$/.exec(B.el.style.clipPath);
        assert.ok(clip, `expected two-axis clipping, got ${B.el.style.clipPath}`);
        near(B.w*(1 - Number(clip[1])/100), P.x-B.x, 'revealed width', 0.06);
        near(B.h*(1 - Number(clip[2])/100), P.y-B.y, 'revealed height', 0.06);
      });
      boxes.length = 0;
      api.render(B);
      check(`${file} selection corner follows cursor ${geometry.w}/${fraction}`, () => {
        if (P.x-B.x < 1 || P.y-B.y < 1) { assert.equal(boxes.length, 0); return; }
        const box = boxes[0];
        assert.ok(box, 'selection box missing');
        near(box.x, Math.round(B.x)+0.5, 'fixed left');
        near(box.y, Math.round(B.y)+0.5, 'fixed top');
        near(box.w, Math.round(P.x-B.x), 'selection width');
        near(box.h, Math.round(P.y-B.y), 'selection height');
      });
    }
  }
}
check('both page variants share identical intro behavior', () => assert.equal(sources[0], sources[1]));
console.log(`Intro regression: ${checks-failures}/${checks} checks passed (${root})`);
if (failures) process.exitCode = 1;
