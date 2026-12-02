// 대기 명단을 Supabase waitlist 표로 (12-02 통합 2단계)
// - 표 · 함수 · 행 보안은 supabase/003_shared_access.sql (join_waitlist(), 관리자만 보기 · 지우기)
// - service_role(관리자 키)은 쓰지 않는다: 신청은 공개 키로 join_waitlist() 함수, 보기 · 지우기는 관리자 이메일 로그인 토큰으로
// - 옮기는 동안 새 신청은 Redis에도 같이 남긴다(되돌리기 쉽게). 관리자 화면은 Supabase를 기준으로 보여 준다
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { authCfg, authMode, verifyUser } from './auth';
import { isAdminUser } from './admin';
import { waitKey, type WaitEntry } from './waitlist';

/** Supabase 로그인이 켜져 있으면 대기 명단도 Supabase에 둔다 */
export const waitDbOn = () => authMode() === 'supabase';

const client = (token?: string): SupabaseClient =>
  createClient(authCfg().url, authCfg().anon, {
    auth: { persistSession: false, autoRefreshToken: false },
    ...(token ? { global: { headers: { Authorization: 'Bearer ' + token } } } : {}),
  });

export type WaitRow = { contact_key: string; contact: string; kind: 'email' | 'phone'; role: string; note: string; source: string; created_at: string; notified_at: string | null };
export type WaitView = WaitEntry & { notifiedAt?: string | null };

/** 표의 한 줄 → 관리자 화면이 쓰는 모양 (Redis 때와 같은 이름) */
export const rowToEntry = (r: WaitRow): WaitView => ({ contact: r.contact, kind: r.kind, role: r.role, note: r.note, source: r.source, at: r.created_at, notifiedAt: r.notified_at });

/** 신청 넣기 (같은 연락처면 고쳐 쓰기). 값 검사는 서버(cleanWaitlist)에서 이미 했고, 함수 안에서 한 번 더 한다 */
export async function joinWaitlistDb(e: WaitEntry): Promise<'new' | 'updated' | 'full' | 'error'> {
  try {
    const { data, error } = await client().rpc('join_waitlist', { p_contact: e.contact, p_kind: e.kind, p_role: e.role, p_note: e.note, p_source: e.source || '' });
    if (error) {
      console.error('[sokmal] join_waitlist 실패', error.code, error.message);
      return 'error';
    }
    return data === 'new' || data === 'updated' || data === 'full' ? data : 'error';
  } catch (err) {
    console.error('[sokmal] join_waitlist 연결 실패', err);
    return 'error';
  }
}

/** 관리자 토큰으로 전체 목록 (최근 신청 먼저). 실패하면 null */
export async function listWaitlistDb(token: string): Promise<WaitView[] | null> {
  try {
    const { data, error } = await client(token)
      .from('waitlist')
      .select('contact_key,contact,kind,role,note,source,created_at,notified_at')
      .order('created_at', { ascending: false })
      .limit(5000);
    if (error) {
      console.error('[sokmal] waitlist 읽기 실패', error.code, error.message);
      return null;
    }
    return (data as WaitRow[]).map(rowToEntry);
  } catch {
    return null;
  }
}

/** 관리자 토큰으로 한 사람 지우기 */
export async function deleteWaitlistDb(token: string, e: Pick<WaitEntry, 'contact' | 'kind'>): Promise<boolean> {
  try {
    const { error } = await client(token).from('waitlist').delete().eq('contact_key', waitKey(e));
    if (error) console.error('[sokmal] waitlist 지우기 실패', error.code, error.message);
    return !error;
  } catch {
    return false;
  }
}

/** Redis에만 있는 예전 신청 고르기 (같은 사람 열쇠로 비교) */
export function onlyInOld(old: WaitEntry[], db: WaitEntry[]): WaitEntry[] {
  const have = new Set(db.map((w) => waitKey(w)));
  return old.filter((w) => !have.has(waitKey(w)));
}

/** 예전 신청 옮기기: Supabase에 없는 것만 넣고, 신청 날짜를 원래 날짜로 맞춘다. Redis 쪽은 지우지 않는다 */
export async function migrateWaitlistDb(token: string, old: WaitEntry[]): Promise<{ moved: number; failed: number } | null> {
  const db = await listWaitlistDb(token);
  if (!db) return null;
  let moved = 0;
  let failed = 0;
  for (const w of onlyInOld(old, db)) {
    const r = await joinWaitlistDb(w);
    if (r !== 'new') {
      failed++;
      continue;
    }
    if (w.at) {
      const { error } = await client(token).from('waitlist').update({ created_at: w.at }).eq('contact_key', waitKey(w));
      if (error) console.error('[sokmal] 옮긴 신청 날짜 맞추기 실패', error.code, error.message);
    }
    moved++;
  }
  return { moved, failed };
}

/** 관리자 요청에서 관리자 이메일 로그인 토큰을 꺼낸다. 관리자 코드로만 들어왔으면 null */
export async function adminTokenOf(req: Request): Promise<string | null> {
  const u = await verifyUser(req);
  return u && (await isAdminUser(u)) ? u.token : null;
}
