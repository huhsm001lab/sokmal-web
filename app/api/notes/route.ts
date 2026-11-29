// 작품 서재 (11-29): 배우가 보는 작품 노트 목록. 줄거리·인물·독백 자리 요약과 「원문 보기」 링크만 (원문 글은 없음)
import { publicNote } from '@/lib/notes';
import { gateOf, getStore, json } from '@/lib/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const gate = await gateOf(req);
  if (gate) return json({ error: gate }, 403);
  const store = getStore();
  if (!store) return json({ error: 'not_configured' }, 503);
  const notes = (await store.notes().catch(() => [])).map(publicNote).sort((a, b) => a.title.localeCompare(b.title, 'ko'));
  return json({ notes });
}
