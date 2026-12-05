// 테스터판(Claude 아티팩트)에서 받은 후기·사용 기록 (12-05)
// 아티팩트는 다른 사이트로 직접 보낼 수 없어서, Claude가 아티팩트 저장소에서 읽어 관리자 API로 옮겨 넣는다.
// 같은 id는 한 번만 들어간다(여러 번 옮겨도 겹치지 않음).
export type TrialFeedback = {
  id: string;
  at: string; // ISO 날짜·시간
  who: string; // 테스터 이름(claude.ai 프로필) 또는 '이름 없음'
  kind: 'review' | 'note' | 'usage';
  feature: string; // 독백·해석·사투리·상상 탐구·전체
  answers: Record<string, string>;
  text: string;
  source: string; // 어느 아티팩트에서 왔는지
};
export const TRIAL_MAX = 2000;

const s = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

export function cleanTrialFeedback(v: unknown): TrialFeedback | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const id = s(o.id, 80);
  if (!/^[A-Za-z0-9_:.-]{4,80}$/.test(id)) return null;
  const at = s(o.at, 40);
  if (!at || Number.isNaN(Date.parse(at))) return null;
  const kind = o.kind === 'review' || o.kind === 'note' || o.kind === 'usage' ? o.kind : null;
  if (!kind) return null;
  const answers: Record<string, string> = {};
  if (o.answers && typeof o.answers === 'object') {
    for (const [k, val] of Object.entries(o.answers as Record<string, unknown>).slice(0, 20)) {
      const kk = s(k, 40);
      const vv = typeof val === 'number' || typeof val === 'boolean' ? String(val) : s(val, 600);
      if (kk && vv) answers[kk] = vv;
    }
  }
  return { id, at, who: s(o.who, 60) || '이름 없음', kind, feature: s(o.feature, 40), answers, text: s(o.text, 3000), source: s(o.source, 120) };
}

/* ---------- 링크로 받은 공개 후기 (12-05): 누구나 보내므로 칸을 정해 두고 서버가 id를 만든다 ---------- */
export const PUBLIC_FEATURES = ['독백 만들기', '작품 해석', '사투리 코치', '상상 탐구'] as const;
export const PUBLIC_ROLES = ['입시 준비생', '연기 전공생', '배우', '영화과·연출', '작가', '그 밖에'] as const;
const PUBLIC_Q: Record<string, readonly string[]> = {
  맞았나: ['맞았다', '애매했다', '안 맞았다'],
  AI같았나: ['AI 같았다', '조금', '사람 같았다'],
  새생각: ['떠올랐다', '조금', '아니다'],
  계속쓰기: ['그렇다', '모르겠다', '아니다'],
};
export function cleanPublicFeedback(v: unknown, now = Date.now(), rand = Math.random): TrialFeedback | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (typeof o.website === 'string' && o.website.trim()) return null; // 자동 등록 막기(사람에게는 안 보이는 칸)
  const feats = Array.isArray(o.features) ? o.features.filter((f): f is string => (PUBLIC_FEATURES as readonly string[]).includes(f as string)) : [];
  const answers: Record<string, string> = {};
  for (const [k, opts] of Object.entries(PUBLIC_Q)) {
    const a = (o.answers as Record<string, unknown> | undefined)?.[k];
    if (typeof a === 'string' && opts.includes(a)) answers[k] = a;
  }
  const role = typeof o.role === 'string' && (PUBLIC_ROLES as readonly string[]).includes(o.role) ? o.role : '';
  if (role) answers['하는 일'] = role;
  if (o.consent === true) answers['인용 동의'] = '예';
  const text = s(o.text, 1000);
  if (!text && !Object.keys(answers).some((k) => k in PUBLIC_Q)) return null;
  const src = s(o.source, 40).replace(/[^A-Za-z0-9가-힣 _-]/g, '');
  return {
    id: 'pub_' + now.toString(36) + '_' + Math.floor(rand() * 1e9).toString(36),
    at: new Date(now).toISOString(),
    who: '링크 테스터' + (role ? ' · ' + role : ''),
    kind: 'review',
    feature: feats.join(', ') || '전체',
    answers,
    text,
    source: '링크 후기' + (src ? ' · ' + src : ''),
  };
}
const pubTries = new Map<string, { n: number; first: number }>();
/** 같은 접속 주소에서 10분에 5번까지 */
export function publicTooMany(key: string, now = Date.now()): boolean {
  let r = pubTries.get(key);
  if (!r || now - r.first > 10 * 60 * 1000) r = { n: 0, first: now };
  r.n++;
  pubTries.set(key, r);
  if (pubTries.size > 5000) pubTries.clear();
  return r.n > 5;
}
