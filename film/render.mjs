// Renders the film frame by frame in headless Chromium.
// usage: node render.mjs --out frames [--times 1,7.5,...] [--thirds] [--workers 4] [--from 0 --to 720]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, arr) => {
  if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true]);
  return acc;
}, []));
const out = path.resolve(args.out || 'frames');
fs.mkdirSync(out, { recursive: true });
const timeline = JSON.parse(fs.readFileSync(path.join(root, 'src/timeline.json'), 'utf8'));
const fps = timeline.fps, total = Math.round(timeline.duration * fps);

const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff' };
const server = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(req.url.split('?')[0]));
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
}).listen(0);
const port = server.address().port;

let jobs;
if (args.times) jobs = String(args.times).split(',').map((s, i) => ({ t: parseFloat(s), name: `still_${String(i).padStart(2, '0')}_${s}s.png` }));
else {
  const from = +(args.from || 0), to = +(args.to || total);
  jobs = [];
  for (let f = from; f < to; f++) jobs.push({ t: f / fps, name: `f_${String(f).padStart(4, '0')}.png` });
}
jobs = jobs.filter(j => args.force || !fs.existsSync(path.join(out, j.name)));
const workers = Math.max(1, Math.min(+(args.workers || 1), jobs.length));
console.log(`${jobs.length} frames, ${workers} workers`);

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
let next = 0, done = 0; const t0 = Date.now();
await Promise.all(Array.from({ length: workers }, async () => {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') console.log('[page]', m.text()); });
  page.on('pageerror', e => console.log('[pageerror]', e.message));
  await page.goto(`http://localhost:${port}/index.html${args.thirds ? '?thirds=1' : ''}`);
  await page.waitForFunction(() => window.filmReady === true, null, { timeout: 300000 });
  while (next < jobs.length) {
    const j = jobs[next++];
    for (let attempt = 1; ; attempt++) {
      try {
        await page.evaluate(t => window.renderFrame(t), j.t);
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => r())));
        await page.screenshot({ path: path.join(out, j.name), type: 'png', timeout: 180000 });
        break;
      } catch (e) {
        if (attempt >= 3) throw e;
        console.log(`retry ${j.name} after: ${e.message.split('\n')[0]}`);
      }
    }
    done++;
    if (done % 10 === 0 || done === jobs.length) {
      const el = (Date.now() - t0) / 1000;
      console.log(`${done}/${jobs.length}  ${(el / done).toFixed(2)} s/frame  eta ${((jobs.length - done) * el / done / 60).toFixed(1)} min`);
    }
  }
  await page.close();
}));
await browser.close();
server.close();
