#!/usr/bin/env node
// 원문 지침(docs/, 비공개)을 module-manifest.json대로 절 단위로 잘라 실행 프롬프트 모듈을 만든다 (구현 가이드 03·04절).
// 글은 줄이거나 고치지 않고 그대로 옮긴다. 결과: prompts-private/modules.json (비공개, .gitignore)
// 올리기: SOKMAL_ADMIN_CODE=… node scripts/build-modules.mjs --upload https://sokmal-web.vercel.app
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const man = JSON.parse(fs.readFileSync(path.join(root, 'lib/prompts/module-manifest.json'), 'utf8'));

/** "NN. 제목" 줄로 절을 나눈다. 번호가 하나씩 커지는 줄만 절 제목으로 본다(절 안의 번호 목록과 헷갈리지 않게) */
function splitNum(text) {
  const lines = text.split('\n');
  const out = {};
  let cur = null;
  let next = null;
  for (const line of lines) {
    const m = line.match(/^(?:#+\s*)?(\d{2})\.\s+\S/);
    if (m && (next === null ? true : Number(m[1]) === next)) {
      cur = m[1];
      next = Number(m[1]) + 1;
      out[cur] = [line.replace(/^#+\s*/, '')];
      continue;
    }
    if (cur) out[cur].push(line);
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.join('\n').trim()]));
}
/** "## 4. 제목" 같은 큰 제목으로 나눈다 (철학 문서) */
function splitH2(text) {
  const out = {};
  let cur = null;
  for (const line of text.split('\n')) {
    const m = line.match(/^##\s+(.+)$/);
    if (m) {
      const t = m[1].trim();
      cur = (t.match(/^(\d+)\./) || [null, t.split(/\s+/)[0]])[1];
      out[cur] = [line];
      continue;
    }
    if (cur) out[cur].push(line);
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.join('\n').trim()]));
}

export function buildModules(docsDir = path.join(root, 'docs')) {
  const parts = {};
  for (const [key, d] of Object.entries(man.docs)) {
    const f = path.join(docsDir, d.file);
    if (!fs.existsSync(f)) throw new Error('원문 없음: ' + d.file);
    const t = fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
    parts[key] = d.style === 'h2' ? splitH2(t) : splitNum(t);
  }
  return man.modules.map((m) => {
    const d = man.docs[m.doc];
    const missing = m.sections.filter((s) => !parts[m.doc][s]);
    if (missing.length) throw new Error(`${m.id}: ${d.file}에 없는 절 ${missing.join(', ')}`);
    const text = m.sections.map((s) => parts[m.doc][s]).join('\n\n');
    return {
      id: m.id,
      title: m.title,
      doc: d.name,
      docFile: d.file,
      docVersion: d.version,
      sections: m.sections,
      use: m.use,
      text,
      chars: text.length,
      sha: crypto.createHash('sha256').update(text).digest('hex').slice(0, 10),
      builtAt: new Date().toISOString(),
    };
  });
}

if (import.meta.url === 'file://' + process.argv[1]) {
  const mods = buildModules();
  const outDir = path.join(root, 'prompts-private');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'modules.json'), JSON.stringify(mods, null, 1));
  for (const m of mods) console.log(`${m.id.padEnd(26)} ${m.doc} ${m.docVersion} §${m.sections.join(',')}  ${m.chars}자  ${m.sha}`);
  const i = process.argv.indexOf('--upload');
  if (i > 0) {
    const base = process.argv[i + 1];
    const code = process.env.SOKMAL_ADMIN_CODE;
    if (!base || !code) throw new Error('--upload 주소와 SOKMAL_ADMIN_CODE 환경변수가 필요해요');
    const res = await fetch(base.replace(/\/$/, '') + '/api/admin', { method: 'POST', headers: { 'content-type': 'application/json', 'x-sokmal-admin': code }, body: JSON.stringify({ modules: mods }) });
    console.log('올리기:', res.status, (await res.text()).slice(0, 300));
  }
}
