// 관리자 데이터 (관리자 코드 필요): 테스터별 사용, AI 호출·비용, 의견·후기 / 이름 메모·랜딩 후기 표시
import { adminAuth } from '@/lib/admin';
import { pricesKnown } from '@/lib/ai';
import { aiNotReady, config, hideKeys } from '@/lib/config';
import { kstMonthStartIso } from '@/lib/limits';
import { cleanSwitches } from '@/lib/prompts/switches';
import { cleanGuide } from '@/lib/guide';
import { cleanNote, NOTE_MAX } from '@/lib/notes';
import { cleanTrialFeedback, type TrialFeedback } from '@/lib/trial-feedback';
import { approvalOn, authMode, ownerEmails } from '@/lib/auth';
import { getStore, json, storeKind } from '@/lib/server';
import { accessDbOn, accessToMove, listAccessDb, setAccessDb, trialOpen, type DbAccess } from '@/lib/access-db';
import { adminTokenOf, deleteWaitlistDb, listWaitlistDb, migrateWaitlistDb, onlyInOld, waitDbOn } from '@/lib/waitlist-db';
import { cleanModules, clearModuleCache, localModules, moduleMeta, MODULE_IDS } from '@/lib/prompts/modules';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function gate(req: Request) {
  const c = await adminAuth(req);
  if (c === 'off') return json({ error: 'admin_not_configured' }, 503);
  if (c === 'blocked') return json({ error: 'too_many' }, 429);
  if (c === 'wrong') return json({ error: 'wrong' }, 403);
  if (c === 'not_admin') return json({ error: 'not_admin' }, 403);
  const store = getStore();
  if (!store) return json({ error: 'not_configured' }, 503);
  return store;
}

export async function GET(req: Request) {
  const s = await gate(req);
  if (s instanceof Response) {
    if (s.status === 403) await new Promise((r) => setTimeout(r, 800));
    return s;
  }
  const snap = await s.adminSnapshot(1000);
  if (!snap) return json({ error: 'unsupported' }, 501);
  // 예전 기록에 키가 남아 있어도 화면에는 가려서 보냄
  snap.calls = snap.calls.map((c) => ({ ...c, model: hideKeys(c.model), ...(c.detail ? { detail: hideKeys(c.detail) } : {}) }));
  // 대기 명단 (12-02 통합 2단계): Supabase가 기준. 관리자 이메일로 들어와야 볼 수 있음(관리자 키를 쓰지 않으므로)
  const oldWait = await s.waitlist();
  let waitlist = oldWait;
  let waitInfo: { source: 'redis' | 'supabase'; oldCount: number; needEmail: boolean; dbError: boolean } = { source: 'redis', oldCount: 0, needEmail: false, dbError: false };
  if (waitDbOn()) {
    const tok = await adminTokenOf(req);
    const db = tok ? await listWaitlistDb(tok) : null;
    if (db) {
      waitlist = db;
      waitInfo = { source: 'supabase', oldCount: onlyInOld(oldWait, db).length, needEmail: false, dbError: false };
    } else waitInfo = { source: 'redis', oldCount: 0, needEmail: !tok, dbError: !!tok };
  }
  // 승인 상태 (12-02 통합 3단계): Supabase access 표가 기준, 없으면 예전 Redis 값. 관리자 이메일로 들어와야 읽을 수 있음
  const oldMembers = await s.members();
  let members = oldMembers;
  let accessInfo: { source: 'redis' | 'supabase'; oldCount: number; needEmail: boolean; dbError: boolean; trialOpen: boolean } = { source: 'redis', oldCount: 0, needEmail: false, dbError: false, trialOpen: trialOpen() };
  if (accessDbOn()) {
    const tok = await adminTokenOf(req);
    const db: Map<string, DbAccess> | null = tok ? await listAccessDb(tok) : null;
    if (db) {
      members = oldMembers.map((m) => {
        const v = db.get(m.uid);
        return v ? { ...m, access: v === 'trial' ? ('pending' as const) : v } : m;
      });
      accessInfo = { ...accessInfo, source: 'supabase', oldCount: accessToMove(oldMembers, db).length };
    } else accessInfo = { ...accessInfo, needEmail: !tok, dbError: !!tok };
  }
  return json({
    ...snap,
    monthCostKrw: await s.costSince(kstMonthStartIso()),
    switches: await s.getSwitches(),
    waitlist,
    waitInfo,
    guide: await s.getGuide(),
    // 실행 프롬프트 모듈 (11-28): 서버 저장소에 올린 것(글은 빼고 출처·버전만). 없으면 로컬 파일 여부
    modules: await (async () => {
      const stored = await s.getPromptModules().catch(() => []);
      return { source: stored.length ? 'store' : localModules().length ? 'local' : 'none', list: moduleMeta(stored.length ? stored : localModules()), expected: MODULE_IDS };
    })(),
    reviews: await s.reviews(50),
    notes: await s.notes(),
    trialFeedback: await s.trialFeedback().catch(() => []),
    // 관리자 이메일은 늘 승인으로 보이게 (실제 판단과 같게)
    accessInfo,
    members: members.map((m) => (ownerEmails().includes(m.profile.email.toLowerCase()) ? { ...m, access: 'approved' as const, owner: true } : m)),
    login: { mode: authMode(), approval: approvalOn(), owners: ownerEmails().length },
    meta: {
      storage: storeKind(),
      persistent: ['redis', 'supabase', 'file'].includes(storeKind()),
      provider: config.provider,
      mock: config.mockAi,
      // AI가 꺼져 있으면 이유(값은 넣지 않고 어느 칸이 문제인지만)
      notReady: aiNotReady(),
      pricesKnown: pricesKnown(),
      monthlyBudgetKrw: config.monthlyBudgetKrw || null,
    },
  });
}

export async function POST(req: Request) {
  const s = await gate(req);
  if (s instanceof Response) return s;
  let b: { modules?: unknown; name?: { uid?: unknown; name?: unknown }; approve?: { uid?: unknown; v?: unknown }; switches?: unknown; guide?: unknown; access?: { uid?: unknown; v?: unknown }; note?: unknown; noteDelete?: unknown; waitDelete?: { contact?: unknown; kind?: unknown }; waitMigrate?: unknown; accessMigrate?: unknown; trialFeedback?: unknown };
  try {
    b = await req.json();
  } catch {
    return json({ error: 'bad_request' }, 400);
  }
  if (b.modules !== undefined) {
    const list = cleanModules(b.modules);
    await s.setPromptModules(list);
    clearModuleCache();
    return json({ ok: true, count: list.length, modules: moduleMeta(list) });
  }
  const okUid = (u: unknown): u is string => typeof u === 'string' && /^[A-Za-z0-9-]{4,80}$/.test(u);
  if (b.name && okUid(b.name.uid) && typeof b.name.name === 'string') {
    await s.setName(b.name.uid, b.name.name.trim().slice(0, 40));
    return json({ ok: true });
  }
  if (b.waitDelete && typeof b.waitDelete.contact === 'string' && (b.waitDelete.kind === 'email' || b.waitDelete.kind === 'phone')) {
    const w = { contact: b.waitDelete.contact, kind: b.waitDelete.kind as 'email' | 'phone' };
    if (waitDbOn()) {
      const tok = await adminTokenOf(req);
      if (!tok) return json({ error: 'need_email' }, 403);
      if (!(await deleteWaitlistDb(tok, w))) return json({ error: 'db_error' }, 502);
    }
    await s.removeWaitlist(w); // 옮기는 동안 Redis 쪽 사본도 같이 지움
    return json({ ok: true });
  }
  if (b.waitMigrate === true) {
    if (!waitDbOn()) return json({ error: 'bad_request' }, 400);
    const tok = await adminTokenOf(req);
    if (!tok) return json({ error: 'need_email' }, 403);
    const r = await migrateWaitlistDb(tok, await s.waitlist());
    if (!r) return json({ error: 'db_error' }, 502);
    return json({ ok: true, ...r });
  }
  if (b.access && typeof b.access.uid === 'string' && /^[A-Za-z0-9-]{4,80}$/.test(b.access.uid) && (b.access.v === 'approved' || b.access.v === 'pending' || b.access.v === 'blocked')) {
    if (accessDbOn()) {
      const tok = await adminTokenOf(req);
      if (!tok) return json({ error: 'need_email' }, 403);
      if (!(await setAccessDb(tok, b.access.uid, b.access.v))) return json({ error: 'db_error' }, 502);
    }
    await s.setAccess(b.access.uid, b.access.v); // 옮기는 동안 Redis에도 사본
    return json({ ok: true });
  }
  if (b.accessMigrate === true) {
    if (!accessDbOn()) return json({ error: 'bad_request' }, 400);
    const tok = await adminTokenOf(req);
    if (!tok) return json({ error: 'need_email' }, 403);
    const db = await listAccessDb(tok);
    if (!db) return json({ error: 'db_error' }, 502);
    let moved = 0;
    let failed = 0;
    for (const m of accessToMove(await s.members(), db)) {
      if (await setAccessDb(tok, m.uid, m.access)) moved++;
      else failed++;
    }
    return json({ ok: true, moved, failed });
  }
  // 테스터판(아티팩트) 후기 옮겨 넣기 (12-05): Claude가 아티팩트 저장소에서 읽어 보냄. 같은 id는 건너뜀
  if (Array.isArray(b.trialFeedback)) {
    if (b.trialFeedback.length > 500) return json({ error: 'too_many_items' }, 400);
    const list = b.trialFeedback.map(cleanTrialFeedback).filter((x): x is TrialFeedback => !!x);
    const added = await s.addTrialFeedback(list);
    return json({ ok: true, received: b.trialFeedback.length, valid: list.length, added });
  }
  if (b.note && typeof b.note === 'object') {
    const n = cleanNote(b.note);
    if (!n) return json({ error: 'bad_request' }, 400);
    if ((await s.notes()).length >= NOTE_MAX && !(await s.notes()).some((x) => x.id === n.id)) return json({ error: 'full' }, 400);
    await s.putNote(n);
    return json({ ok: true, note: n });
  }
  if (typeof b.noteDelete === 'string' && /^[a-z0-9-]{6,40}$/.test(b.noteDelete)) {
    await s.removeNote(b.noteDelete);
    return json({ ok: true });
  }
  if (b.guide && typeof b.guide === 'object') {
    const g = cleanGuide({ ...(b.guide as object), updatedAt: new Date().toISOString() });
    await s.setGuide(g);
    return json({ ok: true, guide: g });
  }
  if (b.switches && typeof b.switches === 'object') {
    const next = cleanSwitches({ ...(await s.getSwitches()), ...(b.switches as object) });
    await s.setSwitches(next);
    return json({ ok: true, switches: next });
  }
  if (b.approve && okUid(b.approve.uid)) {
    await s.setApproved(b.approve.uid, b.approve.v === true);
    return json({ ok: true });
  }
  return json({ error: 'bad_request' }, 400);
}
