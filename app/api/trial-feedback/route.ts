// 링크로 뿌린 체험판의 후기 받기 (12-05). /feedback 페이지가 보낸다. 받은 후기는 관리자 「테스터판 후기」에 바로 보인다.
import { clientKey } from '@/lib/invite';
import { getStore, json } from '@/lib/server';
import { cleanPublicFeedback, publicTooMany } from '@/lib/trial-feedback';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (publicTooMany(clientKey(req))) return json({ error: 'too_many' }, 429);
  const raw = await req.text();
  if (raw.length > 6000) return json({ error: 'too_large' }, 413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: 'bad_request' }, 400);
  }
  const f = cleanPublicFeedback(body);
  if (!f) return json({ error: 'bad_request' }, 400);
  const store = getStore();
  if (!store) return json({ error: 'not_configured' }, 503);
  const added = await store.addTrialFeedback([f]);
  if (!added) return json({ error: 'full' }, 503);
  return json({ ok: true });
}
