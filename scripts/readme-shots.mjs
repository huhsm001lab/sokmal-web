// README용 폰 화면 사진 (가짜 AI). 사용: npm run build 후 node scripts/readme-shots.mjs .  → screenshots/
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const repo = path.resolve(process.argv[2] || '.');
const require = createRequire(path.join(repo, 'package.json'));
const { chromium } = require('playwright');
const OUT = path.join(repo, 'screenshots');
fs.mkdirSync(OUT, { recursive: true });
const PORT = 3105, BASE = `http://127.0.0.1:${PORT}`;
const env = { ...process.env, MOCK_AI: '1', SOKMAL_DEV_AUTH: '1', NEXT_TELEMETRY_DISABLED: '1', SOKMAL_NO_LOCAL_MODULES: '1' };
for (const k of ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY']) delete env[k];
const server = spawn('npx', ['next', 'start', '-p', String(PORT)], { cwd: repo, env, stdio: 'ignore', detached: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 개발용 안내(시험 모드 띠·개발 모드 카드·알림)는 실제 서비스에 없는 것이라 사진에서 숨김
const HIDE = '#banner, #hub-acct, .toast { display: none !important; }';
let browser;
try {
  for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE + '/')).ok) break; } catch {} await sleep(200); }
  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ko-KR' });
  const page = await ctx.newPage();
  const shot = async (name) => { await page.addStyleTag({ content: HIDE }); await sleep(400); await page.screenshot({ path: path.join(OUT, name) }); };

  await page.goto(BASE + '/');
  await page.locator('#mode-pick button[data-v="exam"]').click().catch(() => {});
  await sleep(600);
  await shot('1-home.png');

  await page.goto(BASE + '/#monologue');
  await sleep(600);
  await page.locator('[data-group="emotion"] .chip', { hasText: '그리움' }).click();
  await page.locator('#m-run').scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot('2-monologue.png');

  await page.goto(BASE + '/#talk');
  await sleep(600);
  await shot('3-talk.png');

  const lp = await ctx.newPage();
  await lp.goto('file://' + path.join(repo, 'landing', 'index.html'));
  await sleep(800);
  await lp.screenshot({ path: path.join(OUT, '0-landing.png') });
} finally {
  await browser?.close();
  try { process.kill(-server.pid); } catch {}
}
