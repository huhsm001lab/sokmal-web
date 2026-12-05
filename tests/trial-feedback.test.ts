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

import { cleanPublicFeedback, publicTooMany } from '@/lib/trial-feedback';
describe('링크 후기', () => {
  it('정해진 칸만 받고 서버가 id를 만들어요', () => {
    const f = cleanPublicFeedback({ features: ['독백 만들기', '해킹'], role: '배우', answers: { 맞았나: '맞았다', AI같았나: '이상한 값' }, text: ' 좋았어요 ', consent: true, source: '체험판<script>' }, 1_800_000_000_000, () => 0.5)!;
    expect(f.id.startsWith('pub_')).toBe(true);
    expect(f.feature).toBe('독백 만들기');
    expect(f.answers).toEqual({ 맞았나: '맞았다', '하는 일': '배우', '인용 동의': '예' });
    expect(f.who).toBe('링크 테스터 · 배우');
    expect(f.text).toBe('좋았어요');
    expect(f.source).toBe('링크 후기 · 체험판script');
  });
  it('빈 후기와 자동 등록은 막아요', () => {
    expect(cleanPublicFeedback({ text: '' })).toBeNull();
    expect(cleanPublicFeedback({ text: '좋아요', website: 'spam.com' })).toBeNull();
  });
  it('10분에 5번까지', () => {
    for (let i = 0; i < 5; i++) expect(publicTooMany('ip-x', 1000)).toBe(false);
    expect(publicTooMany('ip-x', 1000)).toBe(true);
  });
});
