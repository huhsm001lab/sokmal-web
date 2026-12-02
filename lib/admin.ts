// 관리자 입장 (12-02 통합 1단계): ① 관리자 이메일로 로그인(Supabase 이메일 코드) — 새 방식
//   관리자 이메일 = 환경변수 SOKMAL_OWNER_EMAILS 또는 Supabase admins 표(003_shared_access.sql의 is_admin()).
//   ② 관리자 코드: 환경변수 SOKMAL_ADMIN_CODE (옮기는 동안 남겨 둠). 틀리면 초대 코드와 같은 차단 규칙
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { inviteBlocked, noteInviteFail } from './invite';
import { authCfg, authMode, ownerEmails, verifyUser, type AuthUser } from './auth';

export const adminCode = () => (process.env.SOKMAL_ADMIN_CODE ?? '').trim();
const hash = (s: string) => crypto.createHash('sha256').update(s).digest();

/** 'ok' | 'off'(관리자 코드를 정하지 않음) | 'blocked' | 'wrong' */
export function adminCheck(req: Request): 'ok' | 'off' | 'blocked' | 'wrong' {
  const real = adminCode();
  if (!real) return 'off';
  if (inviteBlocked(req)) return 'blocked';
  const given = (req.headers.get('x-sokmal-admin') || '').trim();
  if (given && crypto.timingSafeEqual(hash(given), hash(real))) return 'ok';
  noteInviteFail(req);
  return 'wrong';
}

/* ---------- 관리자 이메일 로그인 ---------- */
const g = globalThis as unknown as { __sokmalAdm?: Map<string, { ok: boolean; at: number }> };
const admCache = () => (g.__sokmalAdm ??= new Map());

/** 이 사람이 관리자 이메일인가: 환경변수 목록 또는 Supabase admins 표(사용자 토큰으로 is_admin() 호출, 60초 기억) */
export async function isAdminUser(u: AuthUser): Promise<boolean> {
  if (ownerEmails().includes(u.email)) return true;
  if (authMode() !== 'supabase') return false;
  const c = admCache();
  const hit = c.get(u.token);
  if (hit && Date.now() - hit.at < 60_000) return hit.ok;
  let ok = false;
  try {
    const sb = createClient(authCfg().url, authCfg().anon, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: 'Bearer ' + u.token } },
    });
    const { data, error } = await sb.rpc('is_admin');
    ok = !error && data === true;
    if (error) console.error('[sokmal] is_admin 확인 실패(003 SQL을 실행했는지 확인)', error.code, error.message);
  } catch {
    ok = false;
  }
  c.set(u.token, { ok, at: Date.now() });
  if (c.size > 500) c.clear();
  return ok;
}

/** 관리자 입장 확인. 로그인 토큰이 있으면 먼저 관리자 이메일인지 보고, 아니면 관리자 코드로 확인
 *  'ok' | 'off'(코드도 없고 로그인도 없음) | 'blocked' | 'wrong'(코드 틀림) | 'not_admin'(로그인했지만 관리자 이메일 아님) */
export async function adminAuth(req: Request): Promise<'ok' | 'off' | 'blocked' | 'wrong' | 'not_admin'> {
  const hasToken = /^Bearer\s+\S/i.test(req.headers.get('authorization') || '');
  const hasCode = !!(req.headers.get('x-sokmal-admin') || '').trim();
  if (hasToken) {
    const u = await verifyUser(req);
    if (u && (await isAdminUser(u))) return 'ok';
    if (!hasCode) return 'not_admin';
  }
  return adminCheck(req);
}
