// 11-28 4개 지침 적용 화면 확인 (가짜 AI + 로컬 원문 모듈 prompts-private/modules.json)
// 입시·매체 독백 생성 → 평가 → 수정, 설정·검수 결과, 독백 → 분석(연출 관점), 연기 대화 전문 영역, 관리자 모듈 표
// 사용: node scripts/build-modules.mjs && npm run build && node e2e/pipeline.mjs
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = 3106;
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = new URL('./out/', import.meta.url).pathname;
fs.mkdirSync(OUT, { recursive: true });
if (!fs.existsSync(new URL('../prompts-private/modules.json', import.meta.url))) {
  console.log('건너뜀: prompts-private/modules.json 없음 (node scripts/build-modules.mjs 먼저)');
  process.exit(0);
}
const ADMIN = 'Admin-Pipe-55';
const env = { ...process.env, MOCK_AI: '1', SOKMAL_DEV_AUTH: '1', SOKMAL_ADMIN_CODE: ADMIN, NEXT_TELEMETRY_DISABLED: '1' };
for (const k of ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'KV_REST_API_URL', 'KV_REST_API_TOKEN', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'SOKMAL_LOCAL_DATA', 'SOKMAL_NO_LOCAL_MODULES']) delete env[k];
const server = spawn('npx', ['next', 'start', '-p', String(PORT)], { env, stdio: 'ignore', detached: true });
let code = 0;
const b = await chromium.launch();
try {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(BASE + '/')).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'ko-KR' });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(String(e)));
  const usage = () => p.evaluate(async () => (await (await fetch('/api/usage', { headers: await window.SokmalAuth.headers() })).json()).usage);
  const waitDone = (sel) => p.locator(sel + ' .out-acts:not([hidden]) button').first().waitFor({ timeout: 20000 });
  await p.goto(BASE + '/');
  await p.locator('#mode-pick button[data-v="exam"]').click().catch(() => {});

  // 1) 입시 독백 90초: 상황 없이 → 생성 → 평가(낮음) → 수정 → 재평가(통과)
  await p.goto(BASE + '/#monologue');
  await p.locator('[data-group="length"] .chip', { hasText: '90초' }).click();
  await p.click('#m-run');
  await p.locator('#m-ask button', { hasText: '질문 없이 바로 쓰기' }).waitFor({ timeout: 15000 });
  await p.locator('#m-ask button', { hasText: '질문 없이 바로 쓰기' }).click();
  await waitDone('#m-out');
  const body = await p.locator('#m-out .out-body').textContent();
  assert.match(body, /\(고친 대사\)/, '수정본이 나와야 함');
  assert.doesNotMatch(body, /\[설계\]|"dialogue"/, 'JSON·설계가 보이면 안 됨');
  const line = await p.locator('#m-out .eval-line').textContent();
  assert.match(line, /AI 검수를 거친 독백이에요 · 고쳐 쓴 횟수 1번/);
  assert.doesNotMatch(line, /점/, '배우 화면에 점수가 보이면 안 됨');
  await p.locator('#m-out .mono-set summary').click();
  assert.match(await p.locator('#m-out .mono-set').textContent(), /원창작[\s\S]*입시 독백[\s\S]*약 90초 \(글로 본 추정치/);
  await p.locator('#m-out .mono-eval summary').click();
  const evText = await p.locator('#m-out .mono-eval').textContent();
  assert.match(evText, /실제 낭독·공연으로 확인한 게 아니고[\s\S]*잘된 점/);
  assert.doesNotMatch(evText, /\d+ \/ \d+|점수/, '검수 내용에도 점수가 없어야 함');
  assert.equal((await usage()).mono.run, 1, '독백 1번으로 셈 (AI는 4번 불러도)');
  await p.screenshot({ path: OUT + '20-pipeline-admission.png', fullPage: true });

  // 2) 매체·오디션 독백
  await p.locator('[data-group="mtype"] .chip', { hasText: '매체·오디션 독백' }).click();
  await p.locator('#m-more summary').click();
  await p.fill('#m-event', '룸메이트가 말없이 이사 날짜를 잡았다');
  await p.click('#m-run');
  await p.locator('#m-ask button', { hasText: '질문 없이 바로 쓰기' }).click();
  await waitDone('#m-out');
  await p.locator('#m-out .mono-set summary').click();
  assert.match(await p.locator('#m-out .mono-set').textContent(), /영화·드라마 오디션/);

  // 3) 독백 → 분석 (전문 모드 · 연출 관점)
  await p.locator('#m-out .out-acts button', { hasText: '이 독백 분석하기' }).click();
  await p.waitForFunction(() => location.hash === '#analysis');
  assert.match(await p.inputValue('#a-text'), /고친 대사/);
  await p.locator('#mode-top button[data-v="pro"]').click();
  await p.locator('#a-view button[data-v="theatre"]').click();
  await p.locator('#a-start button[data-v="direct"]').click();
  await p.click('#a-run');
  await waitDone('#a-out');

  // 4) 연기 대화: 영역 밖 질문은 안내만, 횟수 안 셈 / 연기 질문은 답
  await p.goto(BASE + '/#talk');
  const t0 = (await usage()).talk;
  await p.fill('#t-q', '[범위 밖 시험] 이번 주 주식 뭐 사요?');
  await p.click('#t-send');
  await p.locator('#t-log .talk-turn .out-acts button').first().waitFor({ timeout: 15000 });
  const turn = await p.locator('#t-log .talk-turn').first().textContent();
  assert.match(turn, /전문 영역 밖 질문이라 오늘 횟수는 세지 않았어요/);
  assert.doesNotMatch(turn, /\[전문 영역 안내\]/);
  const t1 = (await usage()).talk;
  assert.equal(t1.run + t1.follow, t0.run + t0.follow, '영역 밖 질문은 횟수를 돌려줌');
  await p.screenshot({ path: OUT + '21-talk-scope.png', fullPage: true });

  // 5) 관리자: 모듈 표, 평가·수정 스위치, 단계별 기록·검수 기록
  const a = await b.newPage({ viewport: { width: 1280, height: 900 } });
  a.on('pageerror', (e) => errors.push('admin: ' + e));
  await a.goto(BASE + '/admin');
  await a.fill('#adm-code', ADMIN);
  await a.click('#adm-go');
  await a.locator('#adm-nav').waitFor({ timeout: 8000 });
  await a.click('#adm-nav [data-k="rules"]');
  const rules = await a.locator('.adm-sec[data-k="rules"]').textContent();
  assert.match(rules, /내 컴퓨터의 모듈 파일/);
  assert.match(rules, /monologue-core[\s\S]*독백 제작 V2\.1/);
  assert.match(rules, /analysis-film/);
  assert.equal(await a.isChecked('#sw-monoPipeline'), true);
  await a.click('#adm-nav [data-k="logs"]');
  const logs = await a.locator('.adm-sec[data-k="logs"]').textContent();
  for (const f of ['THEATRE_ADMISSION', '·생성', '·평가1', '·수정1', '·평가2', 'SCREEN_AUDITION', '해석·pro·연출 (연극)', '연기 대화', '[영역 밖]']) assert.ok(logs.includes(f), '기록에 ' + f);
  assert.match(logs, /점수 73 → 100/);
  await a.screenshot({ path: OUT + '22-admin-modules.png', fullPage: true });
  // 스위치 끄면 생성만
  await a.click('#adm-nav [data-k="rules"]');
  await a.click('#sw-monoPipeline');
  await a.waitForFunction(() => /꺼짐/.test(document.querySelector('label[for="sw-monoPipeline"] .sw-state')?.textContent || ''));
  await p.goto(BASE + '/#monologue');
  await p.click('#m-run');
  await p.locator('#m-ask button', { hasText: '질문 없이 바로 쓰기' }).click();
  await waitDone('#m-out');
  assert.match(await p.locator('#m-out .eval-line').textContent(), /평가·수정 단계 없이/);
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 390, '폰에서 가로로 넘치면 안 됨');
  assert.deepEqual(errors, []);
  console.log('4개 지침 적용 확인 통과 (입시 90초 생성→평가→수정→재평가·매체 오디션·설정/검수 표시·독백→연출 분석·연기 대화 영역 밖·관리자 모듈·단계별 기록·평가 끄기)');
} catch (e) {
  console.log('실패:', e.message);
  code = 1;
} finally {
  await b.close();
  try {
    process.kill(-server.pid, 'SIGTERM');
  } catch {}
}
process.exit(code);
