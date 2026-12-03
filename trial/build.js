// 부산·경남 규칙 파일을 체험판 페이지에 넣어 완성 파일을 만듦
const fs = require('fs');
const [RULEFILE, TPL, OUT, GUIDEFILE] = process.argv.slice(2);
const d = JSON.parse(fs.readFileSync(RULEFILE, 'utf8'));
const g = JSON.parse(fs.readFileSync(GUIDEFILE, 'utf8'));
const gr = g.regions[d.code];
const rules = [];
const add = (p, i, t, w, s) => rules.push({ id: p + (i + 1), t, w: w || '', s: s || [] });
d.endings.forEach((e, i) => add('E', i, `${e.standard} → ${e.dialect}`, [e.condition, e.example_standard && `예) ${e.example_standard} → ${e.example_dialect}`].filter(Boolean).join(' '), e.source_ids));
d.vocabulary.forEach((v, i) => add('V', i, `${v.standard} → ${v.dialect}`, v.note, v.source_ids));
d.pronunciation.forEach((p, i) => add('P', i, '발음: ' + p.rule.split(/[.。]/)[0], p.example ? `예) ${p.example}` : '', p.source_ids));
d.examples.forEach((x, i) => add('X', i, `${x.standard} → ${x.dialect}`, x.note, x.source_ids));
// 사용자가 직접 확인한 보고서의 'use' 항목도 근거 있는 규칙(G)으로 넣음
(gr ? gr.use : []).forEach((u, i) => add('G', i, '확인된 보고서: ' + u, '', []));
const find = (re) => { const r = rules.find(r => re.test(r.t)); return r ? r.id : null; };
const demo = {
  wa: find(/^왜\b|^왜 →|왜.*→.*와/),
  ni: find(/^너\b.*→|^너 →|너.*→ *니/),
  ga: find(/→ *-가\?/),
  na: find(/→ *-나\?/),
  meo: find(/ㅝ/)
};
const R = {
  rules,
  sources: d.sources.map(s => ({ id: s.id, title: s.title, url: s.url })),
  guide: d.conversion_guidelines,
  mistakes: d.common_mistakes,
  file: d,
  report: { principles: g.general.principles, use: gr ? gr.use : [], avoid: gr ? gr.avoid : [] },
  demo
};
const json = JSON.stringify(R).replace(/</g, '\\u003c');
const html = fs.readFileSync(TPL, 'utf8').replace('/*RULES*/null', json);
fs.writeFileSync(OUT, html);
console.log('rules', rules.length, 'sources', R.sources.length, 'demo', JSON.stringify(demo), 'bytes', Buffer.byteLength(html));
for (const k of Object.keys(demo)) { const r = rules.find(x => x.id === demo[k]); console.log(k, r && r.t); }
