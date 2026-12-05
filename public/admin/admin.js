/* SOKMAL 관리자 페이지 (11-27). 시제품 관리자 화면(legacy/index.html 의 Admin)을 바탕으로, 서버(/api/admin) 데이터로 그린다 */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k === 'class') e.className = v;
      else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else if (v === true) e.setAttribute(k, '');
      else if (v !== false && v != null) e.setAttribute(k, v);
    }
    for (const c of kids.flat()) {
      if (c == null || c === false) continue;
      e.append(c.nodeType ? c : document.createTextNode(String(c)));
    }
    return e;
  }
  let toastEl = null, toastT = null;
  function toast(msg) {
    if (toastEl) toastEl.remove();
    toastEl = h('div', { class: 'toast', role: 'status' }, msg);
    document.body.append(toastEl);
    clearTimeout(toastT);
    toastT = setTimeout(() => { toastEl && toastEl.remove(); toastEl = null; }, 2600);
  }
  function copyText(t) {
    const p = navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(t) : Promise.reject();
    p.then(() => toast('복사했어요'), () => toast('복사가 막혀 있어요. 글자를 길게 눌러 직접 선택해 주세요'));
  }
  const KEY = 'sokmal.admin';
  const getCode = () => { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } };
  const setCode = (v) => { try { v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY); } catch (e) {} };
  const won = (n) => '₩' + Math.round(n || 0).toLocaleString('ko-KR');
  const ymdOf = (t) => { if (!t) return ''; const d = new Date(t); return (d.getMonth() + 1) + '/' + d.getDate(); };
  const timeOf = (iso) => { if (!iso) return ''; const d = new Date(iso); return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  const dayShort = (d) => (d ? d.slice(5).replace('-', '/') : '-');

  /* 시제품과 같은 후기 설문 8문항 */
  const RV_Q = [
    { k: 'career', q: '연기·창작을 한 지는?', o: ['준비 중', '1년 안', '1~3년', '3~10년', '10년 넘게'] },
    { k: 'most', q: '가장 많이 쓴 기능은?', o: ['해석', '독백 만들기', '내 이미지', '내 기록'] },
    { k: 'help', q: '가장 도움이 된 점은?', o: ['시야가 넓어졌다', '시간이 줄었다', '내 이야기를 꺼내게 됐다', '글이 좋아졌다', '별로 없었다'] },
    { k: 'miss', q: '가장 아쉬운 점은?', o: ['AI 티가 난다', '흐름이 약하다', '정해 주는 느낌', '정보가 틀렸다', '느리거나 불편하다', '딱히 없다'] },
    { k: 'own', q: '결과가 내 것 같았나요?', o: ['내 것 같았다', '반반', '남의 것 같았다'] },
    { k: 'again', q: '정식으로 나오면 또 쓸 건가요?', o: ['꼭 쓴다', '아마 쓴다', '모르겠다', '안 쓴다'] },
    { k: 'price', q: '돈을 낸다면 한 달에 얼마까지 괜찮나요?', o: ['무료일 때만', '5천 원까지', '1만 원까지', '2만 원까지', '그 이상도'] },
    { k: 'recommend', q: '주변 사람에게 권하겠어요?', o: ['꼭 권한다', '권할 만하다', '글쎄', '안 권한다'] },
  ];
  const STATUS = { ok: '완료', meta: '확인 질문', refused: '거절', error: '오류', cancelled: '중단' };

  /* 12-02 관리자 이메일 로그인: 앱과 같은 로그인(window.SokmalAuth, app/AuthBridge.tsx)을 쓴다 */
  async function waitAuth() {
    const cfg = window.SOKMAL_CFG || {};
    if (!cfg.auth) return null;
    for (let i = 0; i < 40 && !window.SokmalAuth; i++) await new Promise((r) => setTimeout(r, 50));
    const A = window.SokmalAuth || null;
    if (A) { try { await A.ready; } catch (e) {} }
    return A;
  }
  async function authHeaders() {
    const A = await waitAuth();
    if (!A || !A.state().signedIn) return {};
    try { return await A.headers(); } catch (e) { return {}; }
  }

  async function api(method, body) {
    const code = getCode();
    const res = await fetch('/api/admin', {
      method,
      headers: Object.assign({}, code ? { 'x-sokmal-admin': code } : {}, await authHeaders(), body ? { 'content-type': 'application/json' } : {}),
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
    let j = {};
    try { j = await res.json(); } catch (e) {}
    return { status: res.status, j };
  }

  const login = $('#adm-login'), gate = $('#adm-gate') || login, body = $('#adm-body'), msg = $('#adm-msg');
  const eform = $('#adm-elogin'), emsg = $('#adm-emsg');
  const refreshBtn = $('#adm-refresh'), logoutBtn = $('#adm-logout');
  function showLogin(text) {
    gate.hidden = false; body.replaceChildren(); refreshBtn.hidden = true; logoutBtn.hidden = true;
    msg.textContent = text || '';
    if (emsg) emsg.textContent = '';
    if (eform && !eform.hidden) $('#adm-email-in').focus(); else $('#adm-code').focus();
  }

  async function load() {
    body.replaceChildren(h('p', { class: 'adm-leg' }, '불러오는 중…'));
    let r;
    try { r = await api('GET'); } catch (e) { body.replaceChildren(h('div', { class: 'note warn' }, '연결이 끊겼어요. 인터넷을 확인하고 새로고침을 눌러 주세요.')); return; }
    if (r.status === 200) { gate.hidden = true; refreshBtn.hidden = false; logoutBtn.hidden = false; render(r.j); return; }
    const e = r.j.error;
    if (e === 'not_admin') { showLogin(''); if (emsg) emsg.textContent = '이 이메일은 관리자로 등록되어 있지 않아요. 관리자 이메일로 다시 들어와 주세요.'; }
    else if (e === 'wrong') { setCode(''); showLogin('맞지 않는 관리자 코드예요.'); }
    else if (e === 'too_many') showLogin('여러 번 틀려서 잠시 막혔어요. 15분 뒤에 다시 넣어 주세요.');
    else if (e === 'admin_not_configured') showLogin('관리자 코드가 아직 설정되지 않았어요. Vercel 환경변수 SOKMAL_ADMIN_CODE 를 넣고 다시 배포해 주세요.');
    else if (e === 'not_configured') { gate.hidden = true; body.replaceChildren(h('div', { class: 'note warn' }, '저장소가 연결되지 않았어요. Vercel에서 Upstash Redis를 연결하거나 초대 코드를 설정해 주세요.')); }
    else body.replaceChildren(h('div', { class: 'note warn' }, '데이터를 불러오지 못했어요. 잠시 뒤 새로고침해 주세요.'));
  }

  login.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('#adm-code').value.trim();
    if (!v) { msg.textContent = '관리자 코드를 넣어 주세요.'; return; }
    setCode(v); $('#adm-code').value = ''; msg.textContent = '';
    load();
  });
  refreshBtn.addEventListener('click', load);
  logoutBtn.addEventListener('click', async () => {
    setCode('');
    const A = await waitAuth();
    if (A && A.state().signedIn) { try { await A.signOut(); } catch (e) {} }
    showLogin('나갔어요.');
  });

  /* 이메일 → 숫자 코드 → 들어가기 */
  if (eform) {
    let pendingEmail = '';
    const step = (n) => { $('#adm-e-step1').hidden = n !== 1; $('#adm-e-step2').hidden = n !== 2; };
    eform.addEventListener('submit', async (e) => {
      e.preventDefault();
      const v = $('#adm-email-in').value.trim();
      if (!v) { emsg.textContent = '이메일을 넣어 주세요.'; return; }
      const A = await waitAuth();
      if (!A) { emsg.textContent = '로그인을 불러오지 못했어요. 새로고침해 주세요.'; return; }
      const go = $('#adm-email-go'); go.disabled = true; emsg.textContent = '보내는 중…';
      const r = await A.sendCode(v).catch(() => ({ ok: false, msg: '연결이 끊겼어요. 다시 시도해 주세요.' }));
      go.disabled = false; emsg.textContent = r.msg;
      if (r.ok) { pendingEmail = v; step(2); $('#adm-otp-in').focus(); }
    });
    $('#adm-otp-go').addEventListener('click', async () => {
      const A = await waitAuth();
      const c = $('#adm-otp-in').value.trim();
      if (!A || !c) { emsg.textContent = '메일로 받은 숫자 코드를 넣어 주세요.'; return; }
      const go = $('#adm-otp-go'); go.disabled = true; emsg.textContent = '확인하는 중…';
      const r = await A.verifyCode(pendingEmail, c).catch(() => ({ ok: false, msg: '연결이 끊겼어요. 다시 시도해 주세요.' }));
      go.disabled = false;
      if (!r.ok) { emsg.textContent = r.msg; return; }
      $('#adm-otp-in').value = ''; emsg.textContent = ''; step(1);
      load();
    });
    $('#adm-otp-in').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#adm-otp-go').click(); } });
    $('#adm-otp-back').addEventListener('click', () => { step(1); emsg.textContent = ''; $('#adm-email-in').focus(); });
  }

  let MEM = {};
  function label(t) { const m = MEM[t.uid]; return t.name || (m ? m.profile.name : '') || (t.code ? '코드 ' + t.code : '테스터 ' + t.uid.slice(-4)); }

  /* 승인 상태 안내 (12-02 통합 3단계): 어디서 읽었는지 · 예전 승인 상태 옮기기 */
  function accessNotes(d) {
    const ai = d.accessInfo || {};
    if (ai.needEmail) return h('div', { class: 'note warn' }, '승인 상태는 이제 Supabase에 저장돼요. 관리자 코드로 들어오면 예전 사본만 보이고 바꿀 수 없어요. 「나가기」를 누르고 관리자 이메일로 들어와 주세요.');
    if (ai.dbError) return h('div', { class: 'note warn' }, 'Supabase 승인 상태를 읽지 못했어요. 003 SQL과 admins 표를 확인해 주세요. (지금은 예전 사본을 보여 줘요)');
    if (ai.source !== 'supabase' || !ai.oldCount) return null;
    const btn = h('button', { type: 'button', class: 'btn small' }, '예전 승인 상태 옮기기 (' + ai.oldCount + '명)');
    btn.addEventListener('click', async () => {
      if (!confirm('예전 저장소(Redis)에만 있는 승인 · 막음 ' + ai.oldCount + '명을 Supabase로 옮길까요? 예전 저장소 쪽은 지우지 않아요.')) return;
      btn.disabled = true;
      const r = await api('POST', { accessMigrate: true }).catch(() => ({ status: 0, j: {} }));
      if (r.status === 200) { toast(r.j.moved + '명 옮겼어요' + (r.j.failed ? ' · ' + r.j.failed + '명 실패' : '')); load(); }
      else { btn.disabled = false; toast(r.j && r.j.error === 'need_email' ? '관리자 이메일로 들어와야 옮길 수 있어요' : '옮기지 못했어요'); }
    });
    return h('div', { class: 'note' }, h('p', { style: 'margin:0 0 8px' }, '예전 저장소(Redis)에만 있는 승인 · 막음이 ' + ai.oldCount + '명 있어요. 옮겨도 지금 쓰는 방식은 그대로예요.'), btn);
  }

  /* 대기 명단 안내 (12-02 통합 2단계): 어디서 읽었는지 · 예전 신청 옮기기 */
  function waitNotes(d) {
    const wi = d.waitInfo || {};
    if (wi.needEmail) return h('div', { class: 'note warn' }, '대기 명단은 이제 Supabase에 저장돼요. 관리자 코드로 들어오면 예전 사본만 보여요. 「나가기」를 누르고 관리자 이메일로 들어와 주세요.');
    if (wi.dbError) return h('div', { class: 'note warn' }, 'Supabase 대기 명단을 읽지 못했어요. 003 SQL을 실행했는지, 관리자 이메일이 admins 표에 있는지 확인해 주세요. (지금은 예전 사본을 보여 줘요)');
    if (wi.source !== 'supabase') return null;
    if (!wi.oldCount) return h('p', { class: 'adm-leg' }, '✓ Supabase에 저장된 명단이에요.');
    const btn = h('button', { type: 'button', class: 'btn small' }, '예전 대기 명단 옮기기 (' + wi.oldCount + '명)');
    btn.addEventListener('click', async () => {
      if (!confirm('예전 저장소(Redis)에만 있는 ' + wi.oldCount + '명을 Supabase로 옮길까요? 신청 날짜는 그대로 두고, 예전 저장소 쪽은 지우지 않아요.')) return;
      btn.disabled = true;
      const r = await api('POST', { waitMigrate: true }).catch(() => ({ status: 0, j: {} }));
      if (r.status === 200) { toast(r.j.moved + '명 옮겼어요' + (r.j.failed ? ' · ' + r.j.failed + '명 실패' : '')); load(); }
      else { btn.disabled = false; toast(r.j.error === 'need_email' ? '관리자 이메일로 들어와야 옮길 수 있어요' : '옮기지 못했어요'); }
    });
    return h('div', { class: 'note' }, h('p', { style: 'margin:0 0 8px' }, '예전 저장소(Redis)에만 있는 신청이 ' + wi.oldCount + '명 있어요. 옮기면 이 표에 함께 보여요.'), btn);
  }

  function render(d) {
    MEM = Object.fromEntries((d.members || []).map((m) => [m.uid, m]));
    const testers = (d.testers || []).slice().sort((a, b) => (b.last || '').localeCompare(a.last || ''));
    const byUid = Object.fromEntries(testers.map((t) => [t.uid, t]));
    const who = (uid) => (byUid[uid] ? label(byUid[uid]) : '테스터 ' + String(uid).slice(-4));
    const all = testers.flatMap((t) => ((t.feedback && t.feedback.entries) || []).map((e) => Object.assign({ _who: label(t) }, e)));
    const rvs = testers.filter((t) => t.feedback && t.feedback.review && t.feedback.review.text);
    const sum = (f) => testers.reduce((a, t) => a + f(t), 0);
    const tot = (t, k) => (t.totals[k] ? t.totals[k].run + t.totals[k].follow : 0);
    const useOf = (t) => ['exam', 'pro', 'mono', 'talk'].reduce((a, k) => a + tot(t, k), 0);
    const m = d.meta || {};

    const notes = [];
    if (!m.persistent) notes.push('저장소가 연결되지 않아 서버가 꺼지면 이 기록이 사라져요. Vercel에서 Upstash Redis를 연결해 주세요.');
    if (m.notReady) notes.push('AI가 꺼져 있어요: ' + m.notReady + '. Vercel 환경변수를 확인하고 다시 배포해 주세요.');
    if (m.mock) notes.push('지금은 시험 모드(가짜 답)예요. AI 호출·비용은 실제가 아니에요.');
    if (!m.pricesKnown) notes.push('모델 가격 값을 넣지 않아 AI 비용이 0원으로 보여요. 실제 비용은 OpenAI 대시보드에서 확인해 주세요.');

    const stats = h('div', { class: 'adm-stats admin-stats' },
      h('div', {}, h('b', {}, testers.length), h('span', {}, '참여 테스터')),
      h('div', {}, h('b', {}, sum(useOf)), h('span', {}, 'AI 사용 (해석·독백·연기 대화)')),
      h('div', {}, h('b', {}, sum((t) => t.calls)), h('span', {}, 'AI 호출 (질문 만들기 포함)')),
      h('div', {}, h('b', {}, won(d.monthCostKrw)), h('span', {}, '이번 달 AI 비용' + (m.monthlyBudgetKrw ? ' / 상한 ' + won(m.monthlyBudgetKrw) : ''))),
      h('div', {}, h('b', {}, all.length), h('span', {}, '보낸 의견')),
      h('div', {}, h('b', {}, rvs.length), h('span', {}, '후기 (실어도 됨 ' + rvs.filter((t) => t.feedback.review.consent).length + ')')));

    /* 테스터 표 */
    const tTable = h('table', { class: 'adm-table' },
      h('thead', {}, h('tr', {}, ['이름 메모', '코드', '처음', '마지막', '쓴 날', '해석 입시', '해석 전문', '독백', '줄 고치기', '연기 대화', '한도 걸림', 'AI 호출', '비용', '의견', '후기'].map((x) => h('th', {}, x)))),
      h('tbody', {}, testers.map((t) => {
        const inp = h('input', { type: 'text', value: t.name || '', placeholder: '이름', maxlength: '40', 'aria-label': '이름 메모 ' + (t.code || t.uid.slice(-4)) });
        const save = h('button', { type: 'button', class: 'btn small' }, '저장');
        save.addEventListener('click', async () => {
          save.disabled = true;
          const r = await api('POST', { name: { uid: t.uid, name: inp.value } }).catch(() => ({ status: 0 }));
          save.disabled = false;
          if (r.status === 200) { t.name = inp.value.trim(); toast('이름 메모를 저장했어요'); render(d); } else toast('저장하지 못했어요');
        });
        const fb = t.feedback || {};
        const hits = ['exam', 'pro', 'mono', 'line', 'talk'].reduce((a, k) => a + (t.totals[k] ? t.totals[k].hits : 0), 0);
        return h('tr', {},
          h('td', {}, h('div', { class: 'adm-name' }, inp, save)),
          h('td', {}, t.code || '-'),
          h('td', {}, dayShort(t.first)), h('td', {}, dayShort(t.last)), h('td', { class: 'num' }, t.days),
          h('td', { class: 'num' }, t.totals.exam.run + t.totals.exam.follow),
          h('td', { class: 'num' }, t.totals.pro.run + t.totals.pro.follow),
          h('td', { class: 'num' }, t.totals.mono.run + t.totals.mono.follow),
          h('td', { class: 'num' }, tot(t, 'line')),
          h('td', { class: 'num' }, tot(t, 'talk')),
          h('td', { class: 'num' }, hits),
          h('td', { class: 'num' }, t.calls), h('td', { class: 'num' }, won(t.costKrw)),
          h('td', { class: 'num' }, (fb.entries || []).length),
          h('td', {}, fb.review ? '있음' : fb.reviewSkip ? '미룸' : '없음'));
      })));
    const tCard = h('div', { class: 'card' }, h('h3', {}, '테스터'),
      testers.length ? h('div', { class: 'adm-scroll' }, tTable) : h('div', { class: 'adm-leg' }, '아직 들어온 테스터가 없어요.'),
      h('p', { class: 'adm-leg' }, '이름 메모는 송무만 보여요. 코드를 누구에게 줬는지 적어 두세요.'));

    /* AI 호출 */
    const calls = (d.calls || []).slice(0, 100);
    const cCard = h('div', { class: 'card' }, h('h3', {}, 'AI 호출 (최근 100건)'),
      calls.length ? h('div', { class: 'adm-scroll' }, h('table', { class: 'adm-table' },
        h('thead', {}, h('tr', {}, ['시간', '테스터', '기능', '모델', '입력 토큰', '출력 토큰', '비용', '결과'].map((x) => h('th', {}, x)))),
        h('tbody', {}, calls.map((c) => h('tr', {},
          h('td', {}, timeOf(c.at)), h('td', {}, who(c.uid)), h('td', {}, c.feature), h('td', {}, c.model),
          h('td', { class: 'num' }, (c.inputTokens + c.cacheReadTokens + c.cacheWriteTokens).toLocaleString('ko-KR')),
          h('td', { class: 'num' }, (c.outputTokens || 0).toLocaleString('ko-KR')),
          h('td', { class: 'num' }, won(c.costKrw)), h('td', { style: c.detail ? 'white-space:normal;min-width:220px' : '' }, STATUS[c.status] || c.status, c.detail ? h('div', { class: 'adm-leg' }, c.detail) : null)))))) : h('div', { class: 'adm-leg' }, '아직 AI 호출이 없어요.'));

    /* 지표 3문항 (시제품과 같은 막대) */
    const COL = ['#2F4A7A', '#8FA3C4', '#D9DEE7'];
    const bar = (q, key, opts) => {
      const c = opts.map((o) => all.filter((e) => e[key] === o).length); const n = c.reduce((a, b) => a + b, 0);
      return h('div', { class: 'adm-q' }, h('div', {}, q + ' ', h('span', { class: 'adm-leg' }, '(' + n + '건)')),
        h('div', { class: 'adm-bar' }, ...c.map((v, i) => { const e = h('i'); e.style.width = (n ? v / n * 100 : 0) + '%'; e.style.background = COL[i]; return e; })),
        h('div', { class: 'adm-leg' }, opts.map((o, i) => o + ' ' + c[i]).join(' · ')));
    };
    const byFeat = {};
    all.forEach((e) => { const k = (e.feature || '기타') + (e.mode ? ' · ' + (e.mode === 'exam' ? '입시' : '전문') : ''); byFeat[k] = (byFeat[k] || 0) + 1; });
    const ind = h('div', { class: 'card' }, h('h3', {}, '지표'),
      bar('내게 맞았나요?', 'fit', ['맞았다', '애매하다', '안 맞았다']),
      bar('AI가 쓴 것 같았나요?', 'aiLike', ['사람 같았다', '조금', 'AI 같았다']),
      bar('새로운 생각이 났나요?', 'newThought', ['났다', '조금', '아니다']),
      h('div', { class: 'adm-leg', style: 'margin-top:10px' }, '기능별 의견 수: ' + (Object.entries(byFeat).map(([k, v]) => k + ' ' + v).join(' · ') || '아직 없음')));

    /* 후기 설문 */
    const rvAll = rvs.map((t) => t.feedback.review.answers || {});
    const rbar = (x) => {
      const c = x.o.map((o) => rvAll.filter((a) => a[x.k] === o).length); const n = c.reduce((a, b) => a + b, 0);
      return h('div', { class: 'adm-q' }, h('div', {}, x.q + ' ', h('span', { class: 'adm-leg' }, '(' + n + '명)')),
        h('div', { class: 'adm-bar' }, ...c.map((v, i) => { const e = h('i'); e.style.width = (n ? v / n * 100 : 0) + '%'; e.style.background = ['#1F3A5F', '#2F4A7A', '#5B76A3', '#8FA3C4', '#BCC8DC', '#D9DEE7'][i]; return e; })),
        h('div', { class: 'adm-leg' }, x.o.map((o, i) => o + ' ' + c[i]).join(' · ')));
    };
    const roleOf = (r) => (r.role === '기타' ? (r.roleEtc || '기타') : r.role);
    const roleCnt = {}; rvs.forEach((t) => { const r = roleOf(t.feedback.review); roleCnt[r] = (roleCnt[r] || 0) + 1; });
    const sv = h('div', { class: 'card' }, h('h3', {}, '후기 설문'),
      rvs.length ? h('div', { class: 'adm-leg' }, '하는 일: ' + Object.entries(roleCnt).map(([k, v]) => k + ' ' + v).join(' · ')) : h('div', { class: 'adm-leg' }, '아직 없어요.'),
      ...(rvs.length ? RV_Q.map(rbar) : []));

    /* 후기 목록 */
    const appr = d.approved || {};
    const rvCard = h('div', { class: 'card' }, h('h3', {}, '후기'),
      rvs.length ? null : h('div', { class: 'adm-leg' }, '아직 받은 후기가 없어요. 의견을 2번 보낸 테스터에게 한 번 물어봐요.'),
      ...rvs.sort((a, b) => (b.feedback.review.at || 0) - (a.feedback.review.at || 0)).map((t) => {
        const r = t.feedback.review; const ok = !!appr[t.uid];
        const btn = h('button', { type: 'button', class: 'btn small' + (ok ? '' : ' primary'), disabled: !r.consent }, ok ? '랜딩 표시 빼기' : '랜딩에 쓸 후기로 표시');
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          const res = await api('POST', { approve: { uid: t.uid, v: !ok } }).catch(() => ({ status: 0 }));
          if (res.status === 200) { if (ok) delete appr[t.uid]; else appr[t.uid] = true; toast(ok ? '표시를 뺐어요' : '랜딩에 쓸 후기로 표시했어요'); render(d); } else { btn.disabled = false; toast('저장하지 못했어요'); }
        });
        return h('div', { class: 'adm-rv' },
          h('div', {}, h('span', { class: 'tag' }, roleOf(r)), r.consent ? h('span', { class: 'tag ok' }, '실어도 됨') : h('span', { class: 'tag' }, '내부용만'), ok ? h('span', { class: 'tag ok' }, '랜딩 후보') : null),
          h('p', {}, r.text), h('div', { class: 'adm-leg' }, label(t) + ' · ' + ymdOf(r.at)),
          h('div', { class: 'out-acts' }, btn, h('button', { type: 'button', class: 'btn small', onclick: () => copyText('“' + r.text + '” — ' + (roleOf(r) || '테스터')) }, '복사')));
      }));

    /* 한 줄 의견 */
    const notesList = all.filter((e) => e.note).sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 60);
    const nCard = h('div', { class: 'card' }, h('h3', {}, '한 줄 의견'),
      notesList.length ? null : h('div', { class: 'adm-leg' }, '아직 없어요.'),
      ...notesList.map((e) => h('div', { class: 'adm-row' }, h('div', {}, e.note), h('div', { class: 'm adm-leg' }, e._who + ' · ' + (e.feature || '') + ' · ' + ymdOf(e.at) + ' · ' + [e.fit, e.aiLike, e.newThought].filter(Boolean).join(' / ')))));

    /* 테스터판(Claude 아티팩트) 후기 — Claude가 아티팩트에서 읽어 옮겨 넣음 (12-05) */
    const tf = d.trialFeedback || [];
    const tfRev = tf.filter((x) => x.kind !== 'usage');
    const tfUse = tf.filter((x) => x.kind === 'usage');
    const tfWho = new Set(tf.map((x) => x.who)).size;
    const trialCard = h('div', { class: 'card' }, h('h3', {}, '테스터판 후기 ' + tfRev.length + '건'),
      h('p', { class: 'adm-leg' }, '본인 Claude로 쓰는 테스터판(아티팩트)에서 받은 후기예요. 아티팩트는 이 페이지로 바로 보낼 수 없어서, Claude에게 "테스터판 후기 옮겨줘"라고 하면 옮겨 넣어요. 같은 후기는 두 번 들어가지 않아요.' + (tfUse.length ? ' 사용 기록 ' + tfUse.length + '건 · 테스터 ' + tfWho + '명.' : '')),
      tfRev.length ? null : h('div', { class: 'adm-leg' }, '아직 옮겨 온 후기가 없어요.'),
      ...tfRev.slice(0, 80).map((x) => h('div', { class: 'adm-row' },
        h('div', {}, x.text || Object.entries(x.answers || {}).map(([k, v]) => k + ': ' + v).join(' · ') || '-'),
        h('div', { class: 'm adm-leg' }, [x.who, x.feature, (x.at || '').slice(0, 10), x.text ? Object.entries(x.answers || {}).map(([k, v]) => k + ' ' + v).join(' / ') : ''].filter(Boolean).join(' · ')))));

    /* 대기 명단 (소개 페이지에서 남김) */
    const wl = d.waitlist || [];
    const wCard = h('div', { class: 'card' }, h('h3', {}, '대기 명단 ' + wl.length + '명'),
      h('p', { class: 'adm-leg' }, '소개 페이지에서 사전 신청한 사람이에요. 시작 안내에만 쓰고, 지워 달라고 하면 지워 주세요.'),
      waitNotes(d),
      wl.length ? h('div', { class: 'adm-scroll' }, h('table', { class: 'adm-table' },
        h('thead', {}, h('tr', {}, ['남긴 때', '연락처', '하는 일', '어디서', '한 줄', ''].map((x) => h('th', {}, x)))),
        h('tbody', {}, wl.map((w) => {
          const del = h('button', { type: 'button', class: 'btn small' }, '지우기');
          del.addEventListener('click', async () => {
            if (!confirm(w.contact + ' 을(를) 대기 명단에서 지울까요?')) return;
            del.disabled = true;
            const r = await api('POST', { waitDelete: { contact: w.contact, kind: w.kind } }).catch(() => ({ status: 0 }));
            if (r.status === 200) { d.waitlist = (d.waitlist || []).filter((x) => x !== w); toast('지웠어요'); render(d); } else { del.disabled = false; toast(r.j.error === 'need_email' ? '관리자 이메일로 들어와야 지울 수 있어요' : '지우지 못했어요'); }
          });
          return h('tr', {}, h('td', {}, timeOf(w.at)), h('td', {}, w.contact), h('td', {}, w.role), h('td', {}, w.source || '-'), h('td', { style: 'white-space:normal;min-width:180px' }, w.note || '-'), h('td', {}, del));
        })))) : h('div', { class: 'adm-leg' }, '아직 없어요.'));

    /* CSV */
    const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const download = (name, rows) => {
      const blob = new Blob(['﻿' + rows.map((r) => r.map(q).join(',')).join('\n')], { type: 'text/csv' });
      const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove();
    };
    const today = new Date().toISOString().slice(0, 10);
    const csvFb = h('button', { type: 'button', class: 'btn' }, '의견·후기 CSV');
    csvFb.addEventListener('click', () => {
      const rows = [['구분', '테스터', '코드', '날짜', '기능', '모드', '맞았나', 'AI같았나', '새생각', '한줄의견/후기', '하는 일', '실어도됨', '랜딩후보', ...RV_Q.map((x) => x.q)]];
      testers.forEach((t) => ((t.feedback && t.feedback.entries) || []).forEach((e) => rows.push(['의견', label(t), t.code || '', ymdOf(e.at), e.feature, e.mode, e.fit, e.aiLike, e.newThought, e.note, '', '', ''])));
      rvs.forEach((t) => { const r = t.feedback.review; rows.push(['후기', label(t), t.code || '', ymdOf(r.at), '', '', '', '', '', r.text, roleOf(r), r.consent ? '예' : '아니오', appr[t.uid] ? '예' : '아니오', ...RV_Q.map((x) => (r.answers || {})[x.k] || '')]); });
      download('sokmal-feedback-' + today + '.csv', rows);
    });
    const csvWait = h('button', { type: 'button', class: 'btn' }, '대기 명단 CSV');
    csvWait.addEventListener('click', () => {
      const rows = [['남긴 때', '연락처', '종류', '하는 일', '어디서', '한 줄']];
      (d.waitlist || []).forEach((w) => rows.push([w.at, w.contact, w.kind === 'email' ? '이메일' : '휴대폰', w.role, w.source || '', w.note]));
      download('sokmal-waitlist-' + today + '.csv', rows);
    });
    const csvCalls = h('button', { type: 'button', class: 'btn' }, 'AI 호출 CSV');
    csvCalls.addEventListener('click', () => {
      const rows = [['시간', '테스터', '코드', '기능', '모델', '입력', '캐시 읽기', '캐시 쓰기', '출력', '비용(원)', '결과']];
      (d.calls || []).forEach((c) => { const t = byUid[c.uid]; rows.push([c.at, who(c.uid), t && t.code ? t.code : '', c.feature, c.model, c.inputTokens, c.cacheReadTokens, c.cacheWriteTokens, c.outputTokens, c.costKrw, (STATUS[c.status] || c.status) + (c.detail ? ' · ' + c.detail : '')]); });
      download('sokmal-ai-calls-' + today + '.csv', rows);
    });

    /* 독백 지침 스위치 (11-27): 켜고 끄며 비교. 바로 다음 독백부터 모든 테스터에게 적용 */
    const g0 = d.guide || {};
    /* 실행 지침 모듈 (11-28, 구현 가이드 03~06절): 원문 지침을 절 단위로 자른 것. 글은 보이지 않고 출처·버전만 */
    const md = d.modules || { source: 'none', list: [], expected: [] };
    const have = new Set((md.list || []).map((x) => x.id));
    const missing = (md.expected || []).filter((id) => !have.has(id));
    const sw = Object.assign({ monoPipeline: true }, d.switches || {});
    const pipeBox = h('input', { type: 'checkbox', id: 'sw-monoPipeline', role: 'switch' }); pipeBox.checked = sw.monoPipeline !== false;
    const pipeState = h('b', { class: 'sw-state' }, pipeBox.checked ? '켜짐' : '꺼짐');
    pipeBox.addEventListener('change', async () => {
      pipeBox.disabled = true;
      const r = await api('POST', { switches: { monoPipeline: pipeBox.checked } }).catch(() => ({ status: 0 }));
      pipeBox.disabled = false;
      if (r.status === 200 && r.j.switches) { d.switches = r.j.switches; pipeState.textContent = r.j.switches.monoPipeline ? '켜짐' : '꺼짐'; toast('평가·수정 단계를 ' + (r.j.switches.monoPipeline ? '켰어요' : '껐어요')); }
      else { pipeBox.checked = !pipeBox.checked; toast('바꾸지 못했어요. 다시 눌러 주세요'); }
    });
    const swCard = h('div', { class: 'card' }, h('h3', {}, '실행 지침 (원문 모듈)'),
      h('p', { class: 'adm-leg' }, '서비스 철학 V1.0 · 독백 제작 V2.1 · 대본 분석 V1.0 원문을 절 단위로 그대로 잘라, 기능마다 필요한 것만 AI에게 보내요. 원문 글은 공개 저장소에 없고 서버 저장소에만 있어요.'),
      h('p', { class: 'adm-leg', style: 'margin:0 0 6px' }, '지금: ' + ({ store: '서버 저장소에 올린 모듈', local: '내 컴퓨터의 모듈 파일 (개발용)', none: '모듈 없음 — 예전 방식으로 동작' }[md.source] || md.source) + (missing.length ? ' · 빠진 모듈: ' + missing.join(', ') : '')),
      (md.list || []).length ? h('div', { class: 'adm-scroll' }, h('table', { class: 'adm-table' },
        h('thead', {}, h('tr', {}, ['모듈', '원문', '절', '글자', '지문(sha)', '쓰는 곳'].map((x) => h('th', {}, x)))),
        h('tbody', {}, md.list.map((m) => h('tr', {}, h('td', {}, h('b', {}, m.id), h('div', { class: 'adm-leg' }, m.title)), h('td', {}, m.doc + ' ' + m.docVersion), h('td', { style: 'white-space:normal;min-width:120px' }, '§' + (m.sections || []).join(',')), h('td', { class: 'num' }, (m.chars || 0).toLocaleString('ko-KR')), h('td', {}, m.sha), h('td', { style: 'white-space:normal;min-width:140px' }, m.use || '')))))) : null,
      h('label', { class: 'sw-row', for: 'sw-monoPipeline' }, pipeBox, h('span', { class: 'sw-txt' }, h('b', {}, '독백 평가·수정 단계'), h('span', {}, '새로 쓰기: 생성 → 평가(100점표·필수 검수) → 수정(최대 2번) → 재평가. AI를 2~6번 불러 시간·비용이 늘어요. 끄면 생성만 해요.')), pipeState),
      h('p', { class: 'adm-leg', style: 'margin:0' }, '아래 기준 글 칸은 모듈 위에 덧붙는 추가 기준이에요. 새로 쓰기 독백은 모듈만 쓰고, 다듬기·번안·갈래에는 독백 제작 기준 칸이 덧붙어요.'));

    /* 가입·승인 (11-28): 로그인한 사람의 프로필과 승인 */
    const members = d.members || [];
    const lg = d.login || {};
    const ACC = { approved: '승인됨', pending: '대기', blocked: '막음' };
    const accBtn = (m, v, label, pri) => {
      const b = h('button', { type: 'button', class: 'btn small' + (pri ? ' primary' : '') }, label);
      b.addEventListener('click', async () => {
        b.disabled = true;
        const r = await api('POST', { access: { uid: m.uid, v } }).catch(() => ({ status: 0 }));
        if (r.status === 200) { m.access = v; toast(m.profile.name + ': ' + ACC[v]); render(d); } else { b.disabled = false; toast(r.j && r.j.error === 'need_email' ? '관리자 이메일로 들어와야 바꿀 수 있어요' : '바꾸지 못했어요'); }
      });
      return b;
    };
    const waitN = members.filter((m) => m.access === 'pending').length;
    const mCard = !lg.mode ? null : h('div', { class: 'card' }, h('h3', {}, '가입·승인' + (waitN ? ' — 대기 ' + waitN + '명' : '')),
      h('p', { class: 'adm-leg' }, (lg.approval ? ((d.accessInfo || {}).trialOpen ? '무료 체험이 켜져 있어요(SOKMAL_TRIAL_OPEN=1). 승인 전에도 무료 횟수 안에서 AI를 써요.' : '승인한 사람만 AI 기능을 쓸 수 있어요. (무료 체험 스위치 꺼짐)') : '승인제가 꺼져 있어요(SOKMAL_APPROVAL=off). 가입하면 바로 써요.') + (lg.owners ? '' : ' 관리자 이메일(SOKMAL_OWNER_EMAILS)이 비어 있어요.') + (lg.mode === 'fake' ? ' 지금은 시험용 가짜 로그인이에요.' : '')),
      accessNotes(d),
      members.length ? h('div', { class: 'adm-scroll' }, h('table', { class: 'adm-table' },
        h('thead', {}, h('tr', {}, ['가입', '이름', '이메일', '하는 일', '소속', '상태', ''].map((x) => h('th', {}, x)))),
        h('tbody', {}, members.slice().sort((a, b) => (a.access === 'pending' ? -1 : 0) - (b.access === 'pending' ? -1 : 0)).map((m) => h('tr', {},
          h('td', {}, dayShort((m.profile.createdAt || '').slice(0, 10))), h('td', {}, m.profile.name), h('td', {}, m.profile.email), h('td', {}, m.profile.role), h('td', {}, m.profile.affiliation || '-'),
          h('td', {}, h('span', { class: 'tag' + (m.access === 'approved' ? ' ok' : '') }, (ACC[m.access] || m.access) + (m.owner ? ' (관리자)' : ''))),
          h('td', {}, m.owner ? '' : h('div', { class: 'adm-name' },
            m.access !== 'approved' ? accBtn(m, 'approved', '승인', true) : accBtn(m, 'pending', '승인 취소'),
            m.access !== 'blocked' ? accBtn(m, 'blocked', '막기') : null))))))) : h('div', { class: 'adm-leg' }, '아직 가입한 사람이 없어요.'));

    /* 기준 (11-27 독백, 11-28 해석·내 이미지·연기 대화): 한글 그대로 넣고 저장 → 다음 호출부터 적용 */
    const g = Object.assign({ make: '', review: '', reviewOn: false, exam: '', pro: '', proDeep: '', image: '', talk: '', updatedAt: null }, d.guide || {});
    const ta = (id, v, ph) => { const t = h('textarea', { class: 'guide-ta', id, placeholder: ph, maxlength: '60000' }); t.value = v || ''; return t; };
    const cnt = (t) => { const c = h('span', { class: 'adm-leg' }); const f = () => { c.textContent = t.value.length.toLocaleString('ko-KR') + ' / 60,000자'; }; t.addEventListener('input', f); f(); return c; };
    const T = {
      make: ta('guide-make', g.make, '독백 지침을 쓰고 싶을 때만 넣어요. 비워 두면 지침 없이 재료와 결과 형식만 보내요.'),
      review: ta('guide-review', g.review, '여기에 「평가 및 검수 기준」을 붙여 넣어요. 비워 두면 검수하지 않아요.'),
      exam: ta('guide-exam', g.exam, '입시 해석에 더할 기준. 비워 두면 기본 지침만 써요.'),
      pro: ta('guide-pro', g.pro, '전문 해석(주고받기)에 더할 기준. 비워 두면 기본 지침만 써요.'),
      image: ta('guide-image', g.image, '내 이미지에 더할 기준. 비워 두면 기본 지침만 써요.'),
      proDeep: ta('guide-proDeep', g.proDeep, '배우가 「깊은 분석으로 읽기」를 켰을 때만 쓰는 기준. 비워 두면 위 전문 기준을 그대로 써요.'),
      talk: ta('guide-talk', g.talk, '연기 대화의 기준. 비워 두면 기본 원칙(원리는 분명히, 선택은 여러 갈래, 연기 방식은 정해 주지 않음)만 써요.'),
    };
    const revOn = h('input', { type: 'checkbox', id: 'guide-review-on', role: 'switch' }); revOn.checked = !!g.reviewOn;
    const saveG = h('button', { type: 'button', class: 'btn primary' }, '기준 저장');
    saveG.addEventListener('click', async () => {
      saveG.disabled = true;
      const body = { reviewOn: revOn.checked };
      Object.keys(T).forEach((k) => { body[k] = T[k].value; });
      const r = await api('POST', { guide: body }).catch(() => ({ status: 0 }));
      saveG.disabled = false;
      if (r.status === 200 && r.j.guide) { d.guide = r.j.guide; toast('기준을 저장했어요. 다음 호출부터 적용돼요'); render(d); } else toast('저장하지 못했어요. 다시 눌러 주세요');
    });
    const fld = (label, k) => [h('label', { class: 'f', for: T[k].id }, label), T[k], cnt(T[k])];

    const PANES = [
      ['mono', '독백', [...fld('창작 독백 제작 기준', 'make'), ...fld('평가 및 검수 기준', 'review'),
        h('label', { class: 'sw-row', for: 'guide-review-on' }, revOn, h('span', { class: 'sw-txt' }, h('b', {}, '검수 단계 켜기'), h('span', {}, '1차로 쓴 독백을 검수 기준으로 평가·수정해 최종본만 배우에게 보내요. AI를 두 번 불러 시간·비용이 약 두 배예요.')))]],
      ['exam', '해석 입시', fld('입시 해석 기준 (기본 지침 끝에 덧붙음)', 'exam')],
      ['pro', '해석 전문', [...fld('전문 해석 기준 (기본 지침 끝에 덧붙음)', 'pro'), ...fld('깊은 분석 기준 (배우가 켰을 때만, 위 기준 대신 씀)', 'proDeep')]],
      ['image', '내 이미지', fld('내 이미지 기준 (기본 지침 끝에 덧붙음)', 'image')],
      ['talk', '연기 대화', fld('연기 대화 기준', 'talk')],
    ];
    window.__gTab = window.__gTab || 'mono';
    const panes = {};
    const tabs = h('div', { class: 'seg guide-tabs', role: 'tablist' }, PANES.map(([k, label]) => {
      const b = h('button', { type: 'button', role: 'tab', 'data-k': k, class: window.__gTab === k ? 'on' : '' }, label + ((k === 'mono' ? g.make || g.review : g[k]) ? ' •' : ''));
      b.addEventListener('click', () => { window.__gTab = k; tabs.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); Object.entries(panes).forEach(([pk, el]) => { el.hidden = pk !== k; }); });
      return b;
    }));
    PANES.forEach(([k, , kids]) => { panes[k] = h('div', { class: 'guide-pane', 'data-k': k, hidden: window.__gTab !== k }, kids); });
    const gCard = h('div', { class: 'card' }, h('h3', {}, '기준 글 (독백 · 해석 · 내 이미지 · 연기 대화)'),
      h('p', { class: 'adm-leg' }, '한글 그대로 붙여 넣고 저장하면 바로 다음 호출부터 적용돼요. 다시 배포할 필요 없어요. • 표시는 기준이 들어 있는 탭이에요. ' + (g.updatedAt ? ' 마지막 저장: ' + timeOf(g.updatedAt) : '')),
      tabs, ...Object.values(panes),
      h('div', { class: 'out-acts' }, saveG));

    /* 검수된 작품 노트 (11-28): 해석이 사실의 기준으로 씀. 검수됨만 쓰임 */
    const wNotes = d.notes || [];
    const nf = { id: h('input', { type: 'hidden' }) };
    const inp = (k, label, ph, multi) => {
      const el = multi ? h('textarea', { class: 'guide-ta note-ta', id: 'note-' + k, placeholder: ph, maxlength: k === 'monoSpots' ? '4000' : '6000' }) : h('input', { type: 'text', class: 'note-in', id: 'note-' + k, placeholder: ph, maxlength: k === 'sourceUrl' ? '500' : '100' });
      nf[k] = el;
      return [h('label', { class: 'f', for: 'note-' + k }, label), el];
    };
    const status = h('select', { id: 'note-status', class: 'note-in' }, h('option', { value: '초안' }, '초안 (서비스에 안 씀)'), h('option', { value: '검수됨' }, '검수됨 (해석에 씀)'));
    const fillNote = (n) => {
      nf.id.value = n ? n.id : '';
      ['title', 'author', 'summary', 'characters', 'monoSpots', 'checkedBy', 'sourceUrl', 'sourceName'].forEach((k) => { nf[k].value = n ? n[k] || '' : ''; });
      nf.aliases.value = n ? (n.aliases || []).join(', ') : '';
      status.value = n ? n.status : '초안';
      noteForm.hidden = false; nf.title.focus();
    };
    const saveN = h('button', { type: 'button', class: 'btn primary' }, '노트 저장');
    saveN.addEventListener('click', async () => {
      if (!nf.title.value.trim()) { toast('작품명을 넣어 주세요'); return; }
      saveN.disabled = true;
      const note = { id: nf.id.value || undefined, title: nf.title.value, aliases: nf.aliases.value, author: nf.author.value, summary: nf.summary.value, characters: nf.characters.value, monoSpots: nf.monoSpots.value, checkedBy: nf.checkedBy.value, sourceUrl: nf.sourceUrl.value, sourceName: nf.sourceName.value, status: status.value };
      const r = await api('POST', { note }).catch(() => ({ status: 0 }));
      saveN.disabled = false;
      if (r.status === 200 && r.j.note) { d.notes = [...(d.notes || []).filter((x) => x.id !== r.j.note.id), r.j.note]; toast('작품 노트를 저장했어요'); render(d); } else toast(r.j && r.j.error === 'full' ? '노트가 너무 많아요 (200개까지)' : '저장하지 못했어요');
    });
    const noteForm = h('div', { class: 'note-form', hidden: true },
      h('div', { class: 'note warn' }, '작품의 실제 대사(원문)는 넣지 마세요. 줄거리·인물·위치를 내 말로 요약해 적어요.'),
      nf.id, ...inp('title', '작품명', '예) 빈 집', false), ...inp('aliases', '다른 이름 (쉼표로)', '예) 빈집, The Empty House', false), ...inp('author', '작가', '', false),
      ...inp('summary', '줄거리 (사실만, 사건 흐름)', '', true), ...inp('characters', '인물과 관계', '인물: 한 줄 소개 / 누구와 어떤 관계', true), ...inp('monoSpots', '독백 후보 위치', '막·장 단위 위치 / 무슨 장면인지', true),
      ...inp('sourceUrl', '원문 링크 (공개된 곳, 선택)', 'https:// — 배우 화면 「원문 보기」로 열려요', false), ...inp('sourceName', '출처 이름', '예) 조선일보 2026 신춘문예 희곡 당선작', false),
      ...inp('checkedBy', '검수한 사람', '예) 송무', false), h('label', { class: 'f', for: 'note-status' }, '상태'), status,
      h('div', { class: 'out-acts' }, saveN, h('button', { type: 'button', class: 'btn', onclick: () => { noteForm.hidden = true; } }, '닫기')));
    const nCardNotes = h('div', { class: 'card' }, h('h3', {}, '검수된 작품 노트 ' + wNotes.length + '편'),
      h('p', { class: 'adm-leg' }, '해석에서 작품명(또는 본문 첫 줄)이 노트 제목·다른 이름과 맞으면, AI가 이 노트를 사실의 기준으로 써요. 「검수됨」인 노트만 쓰여요. 작품명만 넣어도 지어내지 않고 정리해요.'),
      h('div', { class: 'out-acts' }, h('button', { type: 'button', class: 'btn', id: 'note-new', onclick: () => fillNote(null) }, '+ 새 노트')),
      noteForm,
      wNotes.length ? h('div', { class: 'adm-scroll' }, h('table', { class: 'adm-table' },
        h('thead', {}, h('tr', {}, ['작품', '작가', '상태', '원문', '검수', '고친 때', ''].map((x) => h('th', {}, x)))),
        h('tbody', {}, wNotes.map((n) => {
          const del = h('button', { type: 'button', class: 'btn small' }, '지우기');
          del.addEventListener('click', async () => {
            if (!confirm(n.title + ' 노트를 지울까요?')) return;
            const r = await api('POST', { noteDelete: n.id }).catch(() => ({ status: 0 }));
            if (r.status === 200) { d.notes = (d.notes || []).filter((x) => x.id !== n.id); toast('지웠어요'); render(d); } else toast('지우지 못했어요');
          });
          return h('tr', {}, h('td', {}, n.title + (n.aliases && n.aliases.length ? ' (' + n.aliases.join(', ') + ')' : '')), h('td', {}, n.author || '-'),
            h('td', {}, h('span', { class: 'tag' + (n.status === '검수됨' ? ' ok' : '') }, n.status)), h('td', {}, n.sourceUrl ? h('a', { href: n.sourceUrl, target: '_blank', rel: 'noopener' }, '링크') : '-'), h('td', {}, n.checkedBy || '-'), h('td', {}, timeOf(n.updatedAt)),
            h('td', {}, h('div', { class: 'adm-name' }, h('button', { type: 'button', class: 'btn small', onclick: () => fillNote(n) }, '고치기'), del)));
        })))) : h('div', { class: 'adm-leg' }, '아직 없어요.'));

    /* 검수 기록 (관리자만) */
    const rv = d.reviews || [];
    const rvsCard = h('div', { class: 'card' }, h('h3', {}, '독백 검수 기록 (최근 ' + rv.length + '건)'),
      rv.length ? null : h('div', { class: 'adm-leg' }, '아직 없어요. 검수 단계를 켜면 독백마다 여기에 남아요.'),
      ...rv.map((x) => h('details', { class: 'adm-row' },
        h('summary', {}, timeOf(x.at) + ' · ' + who(x.uid) + ' · ' + x.feature + ' · 점수 ' + (x.before ?? '?') + ' → ' + (x.after ?? '?') + (x.used ? '' : ' · 형식이 깨져 1차본을 보냄')),
        h('div', { class: 'adm-leg', style: 'margin-top:8px' }, '검수'), h('pre', { class: 'guide-pre' }, x.review),
        h('div', { class: 'adm-leg' }, '1차 독백'), h('pre', { class: 'guide-pre' }, x.draft),
        h('div', { class: 'adm-leg' }, '최종 (배우가 받은 것)'), h('pre', { class: 'guide-pre' }, x.final))));

    /* ---------- 주제별 화면 (11-28 개편) ---------- */
    const recent = (d.calls || []).slice(0, 5);
    const errN = (d.calls || []).filter((c) => c.status === 'error').length;
    const todo = [];
    if (waitN) todo.push(['people', '가입 대기 ' + waitN + '명 — 승인해 주세요']);
    if (m.notReady) todo.push(['logs', 'AI가 꺼져 있어요 — 호출 기록에서 이유 보기']);
    if (errN) todo.push(['logs', '최근 AI 오류 ' + errN + '건']);
    const newRv = rvs.filter((t) => t.feedback.review.consent && !appr[t.uid]).length;
    if (newRv) todo.push(['voice', '실어도 되는 후기 ' + newRv + '건 — 랜딩 후보로 고르기']);
    const go = (k) => { SEC = k; try { history.replaceState(null, '', '#' + k); } catch (e) {} paint(); window.scrollTo(0, 0); };
    const homeCards = [
      ...notes.map((n) => h('div', { class: 'note warn' }, n)),
      stats,
      h('div', { class: 'card' }, h('h3', {}, '할 일'),
        todo.length ? h('div', { class: 'todo' }, todo.map(([k, t]) => h('button', { type: 'button', class: 'todo-i', onclick: () => go(k) }, t, h('span', { 'aria-hidden': 'true' }, '›'))))
          : h('div', { class: 'adm-leg' }, '지금 처리할 일이 없어요.')),
      h('div', { class: 'card' }, h('h3', {}, '지금 설정'),
        h('dl', { class: 'kv' },
          h('dt', {}, '로그인'), h('dd', {}, !lg.mode ? '초대 코드' : lg.mode === 'fake' ? '시험용 가짜 로그인' : '이메일 코드 로그인' + (lg.approval ? ' · 승인제' : '')),
          h('dt', {}, '실행 지침'), h('dd', {}, md.source === 'none' ? '모듈 없음 (예전 방식)' : (md.list || []).length + '개 모듈' + (missing.length ? ' (빠짐 ' + missing.length + ')' : '')),
          h('dt', {}, '독백 평가·수정'), h('dd', {}, sw.monoPipeline !== false ? '켜짐' : '꺼짐'),
          h('dt', {}, '독백 검수'), h('dd', {}, g.reviewOn && g.review ? '켜짐 (AI 두 번)' : '꺼짐'),
          h('dt', {}, '작품 노트'), h('dd', {}, wNotes.filter((n) => n.status === '검수됨').length + '편 검수됨 / ' + wNotes.length + '편'),
          h('dt', {}, '저장소'), h('dd', {}, { redis: 'Upstash Redis', supabase: 'Supabase', file: '내 컴퓨터 파일', memory: '서버 메모리(꺼지면 사라짐)' }[m.storage] || m.storage),
          h('dt', {}, 'AI'), h('dd', {}, (m.provider === 'openai' ? 'OpenAI' : 'Anthropic') + (m.mock ? ' · 시험 모드' : m.notReady ? ' · 꺼짐' : ' · 켜짐')))),
      h('div', { class: 'card' }, h('h3', {}, '최근 AI 호출'),
        recent.length ? h('div', { class: 'adm-scroll' }, h('table', { class: 'adm-table' },
          h('thead', {}, h('tr', {}, ['시간', '누가', '기능', '결과'].map((x) => h('th', {}, x)))),
          h('tbody', {}, recent.map((c) => h('tr', {}, h('td', {}, timeOf(c.at)), h('td', {}, who(c.uid)), h('td', {}, c.feature), h('td', {}, STATUS[c.status] || c.status)))))) : h('div', { class: 'adm-leg' }, '아직 없어요.'),
        h('div', { class: 'out-acts' }, h('button', { type: 'button', class: 'btn small', onclick: () => go('logs') }, '전체 기록 보기'))),
    ];
    const SECS = [
      ['home', '한눈에', '', '오늘 볼 것과 지금 설정', homeCards],
      ['people', '사람', waitN ? String(waitN) : '', '가입·승인, 테스터 사용량, 대기 명단', [mCard, tCard, wCard, h('div', { class: 'out-acts' }, csvWait)]],
      ['rules', 'AI 기준', '', '독백·해석·내 이미지·연기 대화에 AI가 따르는 기준', [swCard, gCard]],
      ['notes', '작품 노트', wNotes.length ? String(wNotes.length) : '', '해석이 사실의 기준으로 쓰는 검수된 작품 정보', [nCardNotes]],
      ['logs', '기록', errN ? '!' : '', 'AI 호출·비용, 독백 검수 기록', [cCard, rvsCard, h('div', { class: 'out-acts' }, csvCalls)]],
      ['voice', '의견·후기', newRv ? String(newRv) : '', '테스터가 남긴 지표·후기·한 줄 의견', [ind, sv, rvCard, nCard, trialCard, h('div', { class: 'out-acts' }, csvFb)]],
    ];
    if (!SECS.some((x) => x[0] === SEC)) SEC = 'home';
    const nav = h('nav', { class: 'adm-nav', id: 'adm-nav', 'aria-label': '관리 메뉴' }, SECS.map(([k, t, badge]) =>
      h('button', { type: 'button', 'data-k': k, 'aria-current': SEC === k ? 'page' : false, onclick: () => go(k) }, t, badge ? h('span', { class: 'nav-badge' + (badge === '!' ? ' warn' : '') }, badge) : null)));
    const secEls = SECS.map(([k, t, , lead, kids]) => h('section', { class: 'adm-sec', 'data-k': k, 'aria-label': t },
      h('div', { class: 'sec-head' }, h('h2', {}, t), h('p', { class: 'adm-leg' }, lead)), ...kids));
    function paint() {
      nav.querySelectorAll('button').forEach((b) => { if (b.dataset.k === SEC) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
      secEls.forEach((el) => { el.hidden = el.dataset.k !== SEC; });
    }
    paint();
    body.replaceChildren(
      h('div', { class: 'adm-shell' }, nav, h('div', { class: 'adm-main' }, secEls)));
  }
  let SEC = (location.hash || '').slice(1) || 'home';

  (async () => {
    const A = await waitAuth();
    if (getCode() || (A && A.state().signedIn)) load(); else showLogin('');
  })();
})();
