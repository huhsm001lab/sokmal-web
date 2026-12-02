// 승인 상태 · 무료 체험 (12-02 통합 3단계)
// - 승인 상태는 Supabase access 표가 기준(supabase/003_shared_access.sql). 표에 없으면 예전 Redis 값을 쓴다(옮기기 전 대비)
// - 무료 체험 스위치: 환경변수 SOKMAL_TRIAL_OPEN=1 일 때만 켜짐(기본 꺼짐). 꺼져 있으면 지금처럼 승인된 사람만 AI를 쓴다
// - 체험 중인 사람은 '새로 만들기 · 새로 해석하기'(run)를 할 때 reserve_ai()로 무료 횟수를 센다. 이어서 묻기(follow)는 하루 횟수로만
// - service_role(관리자 키)은 쓰지 않는다: 본인 상태는 본인 토큰, 관리자 작업은 관리자 이메일 토큰
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { approvalOn, authCfg, authMode, ownerEmails, type Access, type AuthUser } from './auth';

export const accessDbOn = () => authMode() === 'supabase';
export const trialOpen = () => (process.env.SOKMAL_TRIAL_OPEN || '').trim() === '1';

export type DbAccess = 'trial' | 'approved' | 'blocked';
const isDb = (v: unknown): v is DbAccess => v === 'trial' || v === 'approved' || v === 'blocked';

const client = (token: string): SupabaseClient =>
  createClient(authCfg().url, authCfg().anon, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: 'Bearer ' + token } },
  });

/** 승인 판단 (순수 함수 — 시험하기 쉽게).
 *  db: Supabase access 표의 값(없으면 null), old: 예전 Redis 값(없으면 null)
 *  체험 스위치가 켜져 있으면 승인 안 된 사람도 통과시키고, AI 쪽에서 무료 횟수로 막는다 */
export function decideAccess(o: { owner: boolean; db: DbAccess | null; old: Access | null; approval: boolean; trial: boolean }): Access {
  if (o.owner) return 'approved';
  const v = o.db ?? o.old;
  if (v === 'blocked') return 'blocked';
  if (v === 'approved') return 'approved';
  if (!o.approval) return 'approved';
  if (o.trial) return 'approved';
  return 'pending';
}

/** 이 사람이 '무료 체험 중'인가 (승인 · 관리자 · 승인제 꺼짐이 아니고, 체험 스위치가 켜져 있을 때) */
export function isTrialCase(o: { owner: boolean; db: DbAccess | null; old: Access | null; approval: boolean; trial: boolean }): boolean {
  if (!o.trial || !o.approval || o.owner) return false;
  const v = o.db ?? o.old;
  return v !== 'approved' && v !== 'blocked';
}

/* 본인 상태 읽기 (30초 기억 — AI를 부를 때마다 묻지 않게) */
const g = globalThis as unknown as { __sokmalAcc?: Map<string, { v: DbAccess | null; at: number }> };
const cache = () => (g.__sokmalAcc ??= new Map());
export const forgetAccess = (uid?: string) => (uid ? cache().delete(uid) : cache().clear());

/** 본인 토큰으로 access 표의 내 줄을 읽는다. 없거나 못 읽으면 null */
export async function myAccessDb(u: AuthUser): Promise<DbAccess | null> {
  if (!accessDbOn()) return null;
  const hit = cache().get(u.id);
  if (hit && Date.now() - hit.at < 30_000) return hit.v;
  let v: DbAccess | null = null;
  try {
    const { data, error } = await client(u.token).from('access').select('status').eq('user_id', u.id).maybeSingle();
    if (error) console.error('[sokmal] access 읽기 실패', error.code, error.message);
    else v = isDb(data?.status) ? data.status : null;
  } catch {
    v = null;
  }
  cache().set(u.id, { v, at: Date.now() });
  if (cache().size > 3000) cache().clear();
  return v;
}

/** 한 사람의 승인 상태 (관리자 이메일 · Supabase · 예전 Redis · 스위치를 모두 따져서) */
export async function accessFor(u: AuthUser, getOld: (uid: string) => Promise<Access | null>) {
  const owner = ownerEmails().includes(u.email);
  const db = owner ? null : await myAccessDb(u);
  const old = owner || db ? null : await getOld(u.id);
  const o = { owner, db, old, approval: approvalOn(), trial: trialOpen() && accessDbOn() };
  return { access: decideAccess(o), trial: isTrialCase(o) };
}

/* ---------- 무료 체험 횟수 ---------- */
export type Reserve = { ok: true; id: number | null; left: number | null } | { ok: false; reason: string; limit?: number };

/** AI를 부르기 직전: 무료 횟수 1번 쓰기. 연결 오류면 막는다(무료 횟수를 넘기지 않게) */
export async function reserveTrial(u: AuthUser, feature: string): Promise<Reserve> {
  try {
    const { data, error } = await client(u.token).rpc('reserve_ai', { p_service: 'sokmal', p_feature: feature });
    if (error) {
      console.error('[sokmal] reserve_ai 실패', error.code, error.message);
      return { ok: false, reason: 'db_error' };
    }
    const d = (data || {}) as { ok?: boolean; id?: number; left?: number | null; reason?: string; limit?: number };
    if (d.ok) return { ok: true, id: typeof d.id === 'number' ? d.id : null, left: d.left ?? null };
    return { ok: false, reason: d.reason || 'db_error', ...(d.limit != null ? { limit: d.limit } : {}) };
  } catch {
    return { ok: false, reason: 'db_error' };
  }
}

/** AI 호출이 실패하면 방금 쓴 무료 횟수를 돌려준다 */
export async function refundTrial(u: AuthUser, id: number | null) {
  if (id == null) return;
  try {
    const { error } = await client(u.token).rpc('refund_ai', { p_id: id });
    if (error) console.error('[sokmal] refund_ai 실패', error.code, error.message);
  } catch {}
}

/* ---------- 관리자 ---------- */
/** 관리자 화면의 값(approved · pending · blocked) → 표의 값 (pending은 trial로 저장) */
export const toDb = (a: Access): DbAccess => (a === 'pending' ? 'trial' : a);

/** 관리자 토큰으로 모든 사람의 상태. 실패하면 null */
export async function listAccessDb(token: string): Promise<Map<string, DbAccess> | null> {
  try {
    const { data, error } = await client(token).from('access').select('user_id,status').limit(10000);
    if (error) {
      console.error('[sokmal] access 목록 실패', error.code, error.message);
      return null;
    }
    return new Map((data as { user_id: string; status: unknown }[]).filter((r) => isDb(r.status)).map((r) => [r.user_id, r.status as DbAccess]));
  } catch {
    return null;
  }
}

/** 관리자 토큰으로 한 사람 상태 바꾸기 (없으면 만든다) */
export async function setAccessDb(token: string, uid: string, a: Access): Promise<boolean> {
  try {
    const { error } = await client(token).from('access').upsert({ user_id: uid, status: toDb(a) }, { onConflict: 'user_id' });
    if (error) console.error('[sokmal] access 저장 실패', error.code, error.message);
    forgetAccess(uid);
    return !error;
  } catch {
    return false;
  }
}

/** 예전 Redis에만 있는 승인 · 막음 (Supabase 표에 없는 사람만). 대기(pending)는 옮길 필요 없음(없으면 체험/대기로 봄) */
export function accessToMove(members: { uid: string; access: Access }[], db: Map<string, DbAccess>) {
  return members.filter((m) => (m.access === 'approved' || m.access === 'blocked') && !db.has(m.uid));
}
