// 승인 상태 · 무료 체험 판단 (12-02 통합 3단계)
import { describe, expect, it } from 'vitest';
import { accessToMove, decideAccess, isTrialCase, toDb } from '@/lib/access-db';

const base = { owner: false, db: null, old: null, approval: true, trial: false } as const;

describe('승인 판단: 무료 체험 스위치 꺼짐 (지금과 같아야 함)', () => {
  it('승인된 사람만 통과, 나머지는 대기, 막음은 막음', () => {
    expect(decideAccess({ ...base, old: 'approved' })).toBe('approved');
    expect(decideAccess({ ...base, old: 'pending' })).toBe('pending');
    expect(decideAccess({ ...base })).toBe('pending');
    expect(decideAccess({ ...base, old: 'blocked' })).toBe('blocked');
    expect(decideAccess({ ...base, owner: true })).toBe('approved');
  });
  it('Supabase 값이 있으면 그게 기준 (예전 Redis 값보다 먼저)', () => {
    expect(decideAccess({ ...base, db: 'approved', old: 'pending' })).toBe('approved');
    expect(decideAccess({ ...base, db: 'blocked', old: 'approved' })).toBe('blocked');
    expect(decideAccess({ ...base, db: 'trial', old: 'approved' })).toBe('pending');
  });
  it('승인제를 끄면 막음만 빼고 통과', () => {
    expect(decideAccess({ ...base, approval: false })).toBe('approved');
    expect(decideAccess({ ...base, approval: false, db: 'blocked' })).toBe('blocked');
  });
  it('스위치가 꺼져 있으면 누구도 체험 중이 아님', () => {
    expect(isTrialCase({ ...base })).toBe(false);
    expect(isTrialCase({ ...base, db: 'trial' })).toBe(false);
  });
});

describe('승인 판단: 무료 체험 스위치 켜짐', () => {
  const on = { ...base, trial: true };
  it('승인 전 사람도 통과 → 체험 중 (AI에서 무료 횟수로 막음)', () => {
    expect(decideAccess({ ...on })).toBe('approved');
    expect(isTrialCase({ ...on })).toBe(true);
    expect(isTrialCase({ ...on, db: 'trial' })).toBe(true);
    expect(isTrialCase({ ...on, old: 'pending' })).toBe(true);
  });
  it('승인된 사람 · 관리자는 체험이 아님(하루 횟수만), 막힌 사람은 계속 막힘', () => {
    expect(isTrialCase({ ...on, db: 'approved' })).toBe(false);
    expect(isTrialCase({ ...on, old: 'approved' })).toBe(false);
    expect(isTrialCase({ ...on, owner: true })).toBe(false);
    expect(decideAccess({ ...on, db: 'blocked' })).toBe('blocked');
    expect(isTrialCase({ ...on, db: 'blocked' })).toBe(false);
  });
  it('승인제를 끄면 체험도 아님 (모두 바로 사용)', () => {
    expect(isTrialCase({ ...on, approval: false })).toBe(false);
  });
});

describe('관리자: 옮길 사람 · 값 바꾸기', () => {
  it('예전 저장소의 승인 · 막음 중 Supabase에 없는 사람만', () => {
    const members = [
      { uid: 'u1', access: 'approved' as const },
      { uid: 'u2', access: 'blocked' as const },
      { uid: 'u3', access: 'pending' as const },
      { uid: 'u4', access: 'approved' as const },
    ];
    const db = new Map([['u4', 'approved' as const]]);
    expect(accessToMove(members, db).map((m) => m.uid)).toEqual(['u1', 'u2']);
  });
  it('관리자 화면의 대기(pending)는 표에 trial로 저장', () => {
    expect(toDb('pending')).toBe('trial');
    expect(toDb('approved')).toBe('approved');
    expect(toDb('blocked')).toBe('blocked');
  });
});
