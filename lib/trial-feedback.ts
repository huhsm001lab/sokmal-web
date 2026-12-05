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
