import { describe, expect, it } from 'vitest';
import { cleanTrialFeedback } from '@/lib/trial-feedback';
import { MemoryStore } from '@/lib/data/memory';

const ok = { id: 'fb_u1_1', at: '2026-12-05T10:00:00.000Z', who: '김배우', kind: 'review', feature: '독백', answers: { 맞았나: '맞았다', 점수: 4 }, text: '질문이 좋았어요', source: '테스터판' };

describe('테스터판 후기', () => {
  it('정상 후기는 통과하고 이상한 값은 걸러요', () => {
    expect(cleanTrialFeedback(ok)?.answers).toEqual({ 맞았나: '맞았다', 점수: '4' });
    expect(cleanTrialFeedback({ ...ok, id: 'x' })).toBeNull();
    expect(cleanTrialFeedback({ ...ok, at: '어제' })).toBeNull();
    expect(cleanTrialFeedback({ ...ok, kind: 'hack' })).toBeNull();
    expect(cleanTrialFeedback({ ...ok, who: '' })?.who).toBe('이름 없음');
  });
  it('같은 id는 한 번만 들어가요', async () => {
    const s = new MemoryStore();
    const f = cleanTrialFeedback(ok)!;
    expect(await s.addTrialFeedback([f, f])).toBe(1);
    expect(await s.addTrialFeedback([f, { ...f, id: 'fb_u1_2', at: '2026-12-06T10:00:00.000Z' }])).toBe(1);
    const list = await s.trialFeedback();
    expect(list.map((x) => x.id)).toEqual(['fb_u1_2', 'fb_u1_1']);
  });
});
