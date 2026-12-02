-- 003: 두 서비스(SOKMAL · 배우의 저장소) 공용 — 승인 상태 · 무료 체험 횟수 · 대기 명단 · 관리자
-- 12-02 초안 (통합 계획서 docs/integration-plan.md 4절). ★ 송무 확인 전 실행 금지 ★
--
-- 실행 방법: Supabase 대시보드 → actor-archive → SQL Editor → New query → 이 파일 전체 붙여 넣기 → Run
-- 여러 번 실행해도 오류 없이 넘어가게 만들었어요 (이미 있으면 건너뜀).
-- 실행한 뒤, 맨 아래 "관리자 이메일 넣기"를 따로 한 번 실행해요. (이메일 값은 이 파일 · 코드 · 커밋에 쓰지 않아요)
--
-- 원칙
-- · service_role(모든 데이터를 여는 관리자 키)은 쓰지 않는다. 관리자 권한은 admins 표 + is_admin() 으로 행 보안(RLS)에서 준다.
-- · 표에 직접 쓰는 건 막고, 횟수 쓰기 · 신청은 아래 함수로만 한다. (횟수를 되돌리거나 남의 기록을 바꾸지 못하게)
-- · 이 Supabase는 새 표에 권한을 자동으로 주지 않으므로(002_grants 참고) 필요한 권한을 직접 준다. 로그인 안 한 사람(anon)에게 표 권한은 주지 않는다.


-- ───────────────────────── 1. 관리자 ─────────────────────────
create table if not exists public.admins (
  email text primary key check (email = lower(email))
);
alter table public.admins enable row level security;
-- 정책을 두지 않음 → 로그인한 사람도 이 표를 직접 볼 수 없다. 아래 is_admin()만 안에서 읽는다.

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.admins
    where email = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- 관리자는 모든 프로필을 볼 수 있게 (관리자 화면 「사람」 목록). 본인 보기 규칙은 002에 그대로 있음
drop policy if exists "profiles_select_admin" on public.profiles;
create policy "profiles_select_admin" on public.profiles for select to authenticated using (public.is_admin());


-- ───────────────────────── 2. 승인 상태 ─────────────────────────
-- trial(무료 체험) · approved(승인) · blocked(막음). 처음 AI를 쓰거나 내 상태를 볼 때 trial로 자동 생성
create table if not exists public.access (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  status      text not null default 'trial' check (status in ('trial', 'approved', 'blocked')),
  updated_at  timestamptz not null default now(),
  updated_by  text not null default ''
);
alter table public.access enable row level security;
drop policy if exists "access_select_own_or_admin" on public.access;
create policy "access_select_own_or_admin" on public.access for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
drop policy if exists "access_admin_insert" on public.access;
create policy "access_admin_insert" on public.access for insert to authenticated with check (public.is_admin());
drop policy if exists "access_admin_update" on public.access;
create policy "access_admin_update" on public.access for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "access_admin_delete" on public.access;
create policy "access_admin_delete" on public.access for delete to authenticated using (public.is_admin());
grant select, insert, update, delete on public.access to authenticated;

-- 관리자가 상태를 바꾸면 바꾼 때 · 바꾼 사람을 자동으로 남김
create or replace function public.access_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce(auth.jwt() ->> 'email', 'system');
  return new;
end $$;
drop trigger if exists access_touch on public.access;
create trigger access_touch before update on public.access for each row execute function public.access_touch();


-- ───────────────────────── 3. 무료 체험 한도 ─────────────────────────
-- 묶음(bucket)별 무료 횟수. 계정 전체 기준, 다시 채워지지 않음. 숫자는 관리자가 이 표에서 바꿀 수 있음
create table if not exists public.trial_limits (
  bucket     text primary key,
  label      text not null,
  free       int  not null default 0 check (free >= 0),
  unlimited  boolean not null default false   -- true = 체험 중에도 횟수 제한 없음(기록만)
);
insert into public.trial_limits (bucket, label, free, unlimited) values
  ('mono',      '독백 만들기',            5,  false),
  ('edit',      '수정 (모두 합쳐)',        10, false),
  ('media',     '영상 · 이미지',           3,  false),
  ('interpret', '해석',                   5,  false),
  ('talk',      '연기 대화',              5,  false),
  ('analyze',   '대본 분석',              5,  false),
  ('imagine',   '상상 탐구 글',           5,  false),
  ('dialect',   '사투리 코치 (당분간 무료)', 0,  true)
on conflict (bucket) do nothing;

-- 기능 이름 → 묶음. 서버 코드가 부르는 이름(service, feature)
create table if not exists public.trial_features (
  service  text not null check (service in ('sokmal', 'dialect')),
  feature  text not null,
  bucket   text not null references public.trial_limits(bucket),
  primary key (service, feature)
);
insert into public.trial_features (service, feature, bucket) values
  ('sokmal',  'mono',    'mono'),       -- 독백 (모드 합산: 새로 쓰기 · 다듬기 · 번안 · 갈래 · 대화로 다듬기). 생성 → 평가 → 수정 → 재평가(AI 2~6번)도 1회로 셈(개발 기록 11-29). ※ 확인 필요: 초안 다듬기 · 대화로 다듬기를 '수정'으로 셀지
  ('sokmal',  'line',    'edit'),       -- 독백 줄 다른 말로
  ('sokmal',  'exam',    'interpret'),  -- 해석 (입시 모드)
  ('sokmal',  'pro',     'interpret'),  -- 해석 (전문 모드) — 두 모드 합쳐 5번
  ('sokmal',  'talk',    'talk'),       -- 연기 대화
  ('dialect', 'convert', 'dialect'),    -- 사투리 변환
  ('dialect', 'prosody', 'dialect'),    -- 억양 표시
  ('dialect', 'tts',     'dialect'),    -- AI 음성
  ('dialect', 'analyze', 'analyze'),    -- 대본 분석
  ('dialect', 'imagine', 'imagine')     -- 상상 탐구 글
  -- 영상 · 이미지(media)는 기능이 생기면 여기에 한 줄 추가
on conflict (service, feature) do nothing;

alter table public.trial_limits enable row level security;
alter table public.trial_features enable row level security;
drop policy if exists "trial_limits_read" on public.trial_limits;
create policy "trial_limits_read" on public.trial_limits for select to authenticated using (true);
drop policy if exists "trial_limits_admin" on public.trial_limits;
create policy "trial_limits_admin" on public.trial_limits for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "trial_features_read" on public.trial_features;
create policy "trial_features_read" on public.trial_features for select to authenticated using (true);
grant select, update on public.trial_limits to authenticated;
grant select on public.trial_features to authenticated;


-- ───────────────────────── 4. AI 사용 기록 ─────────────────────────
create table if not exists public.ai_usage (
  id       bigint generated always as identity primary key,
  user_id  uuid not null references auth.users(id) on delete cascade,
  service  text not null check (service in ('sokmal', 'dialect')),
  feature  text not null,
  bucket   text not null,
  ok       boolean not null default true,   -- AI 호출이 실패하면 false (횟수에서 빠짐)
  at       timestamptz not null default now()
);
create index if not exists ai_usage_user_bucket_idx on public.ai_usage (user_id, bucket) where ok;
alter table public.ai_usage enable row level security;
drop policy if exists "ai_usage_select_own_or_admin" on public.ai_usage;
create policy "ai_usage_select_own_or_admin" on public.ai_usage for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
grant select on public.ai_usage to authenticated;
-- 쓰기 · 고치기 · 지우기 권한은 주지 않음 → 아래 reserve_ai / refund_ai 함수로만


-- ───────────────────────── 5. 대기 명단 (소개 페이지 사전 신청) ─────────────────────────
-- 지금 SOKMAL Redis의 대기 명단과 같은 모양. 예전 휴대폰 기록도 옮길 수 있게 kind를 둠
create table if not exists public.waitlist (
  contact_key  text primary key,                  -- 같은 사람 가리기: 이메일은 소문자, 휴대폰은 숫자만
  contact      text not null,                     -- 화면에 보일 모양
  kind         text not null check (kind in ('email', 'phone')),
  role         text not null default '기타',
  note         text not null default '' check (char_length(note) <= 200),
  source       text not null default '',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  notified_at  timestamptz                        -- 열림 안내 메일을 보낸 때 (1번만)
);
alter table public.waitlist enable row level security;
drop policy if exists "waitlist_admin_select" on public.waitlist;
create policy "waitlist_admin_select" on public.waitlist for select to authenticated using (public.is_admin());
drop policy if exists "waitlist_admin_update" on public.waitlist;
create policy "waitlist_admin_update" on public.waitlist for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "waitlist_admin_delete" on public.waitlist;
create policy "waitlist_admin_delete" on public.waitlist for delete to authenticated using (public.is_admin());
grant select, update, delete on public.waitlist to authenticated;
-- 넣기는 join_waitlist() 함수로만 (로그인 안 한 사람도 신청할 수 있어야 해서)


-- ───────────────────────── 6. 함수 ─────────────────────────

-- 6-1. 내 상태와 남은 무료 횟수 (화면에 "독백 만들기 무료 4번 남았어요" 표시용)
create or replace function public.my_trial() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  st text;
  mult int := 1;
  result jsonb := '{}'::jsonb;
  r record;
begin
  if uid is null then return jsonb_build_object('status', 'login'); end if;
  insert into access (user_id) values (uid) on conflict (user_id) do nothing;
  select status into st from access where user_id = uid;
  if is_admin() then st := 'approved'; end if;
  if exists (select 1 from waitlist where contact_key = lower(coalesce(auth.jwt() ->> 'email', ''))) then mult := 2; end if;
  for r in
    select l.bucket, l.label, l.free * mult as lim, l.unlimited,
           (select count(*) from ai_usage u where u.user_id = uid and u.bucket = l.bucket and u.ok) as used
    from trial_limits l
  loop
    result := result || jsonb_build_object(r.bucket, jsonb_build_object(
      'label', r.label, 'used', r.used,
      'left', case when st <> 'trial' or r.unlimited then null else greatest(r.lim - r.used, 0) end));
  end loop;
  return jsonb_build_object('status', st, 'early', mult = 2, 'buckets', result);
end $$;

-- 6-2. AI를 부르기 직전: 쓸 수 있으면 1건 기록하고 ok=true. 서버가 로그인한 사람의 토큰으로 부른다
--      돌려주는 값 예: {"ok":true,"id":12,"status":"trial","left":4} / {"ok":false,"reason":"trial_used","limit":5}
create or replace function public.reserve_ai(p_service text, p_feature text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  b text; st text; lim int; unl boolean; used int := 0; mult int := 1; new_id bigint;
begin
  if uid is null then return jsonb_build_object('ok', false, 'reason', 'login'); end if;
  select bucket into b from trial_features where service = p_service and feature = p_feature;
  if b is null then return jsonb_build_object('ok', false, 'reason', 'unknown_feature'); end if;

  insert into access (user_id) values (uid) on conflict (user_id) do nothing;
  select status into st from access where user_id = uid;
  if is_admin() then st := 'approved'; end if;
  if st = 'blocked' then return jsonb_build_object('ok', false, 'reason', 'blocked'); end if;

  select free, unlimited into lim, unl from trial_limits where bucket = b;
  if st = 'trial' and not unl then
    if exists (select 1 from waitlist where contact_key = lower(coalesce(auth.jwt() ->> 'email', ''))) then mult := 2; end if;
    perform pg_advisory_xact_lock(hashtext(uid::text || ':' || b));   -- 동시에 눌러도 한도를 넘지 않게
    select count(*) into used from ai_usage where user_id = uid and bucket = b and ok;
    if used >= lim * mult then
      return jsonb_build_object('ok', false, 'reason', 'trial_used', 'limit', lim * mult, 'used', used);
    end if;
  end if;

  insert into ai_usage (user_id, service, feature, bucket) values (uid, p_service, p_feature, b) returning id into new_id;
  return jsonb_build_object('ok', true, 'id', new_id, 'status', st,
    'left', case when st = 'trial' and not unl then lim * mult - used - 1 else null end);
end $$;

-- 6-3. AI 호출이 실패하면 방금 기록을 실패로 (횟수 돌려줌). 본인 것, 10분 안의 것만
create or replace function public.refund_ai(p_id bigint) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update ai_usage set ok = false
  where id = p_id and user_id = auth.uid() and ok and at > now() - interval '10 minutes';
  return found;
end $$;

-- 6-4. 소개 페이지 신청 (같은 연락처면 고쳐 쓰기). 돌려주는 값: 'new' · 'updated' · 'full'
--      ※ 이 함수는 공개 키로 누구나 부를 수 있다. 서버의 스팸 막기(10분 5번 · 숨은 칸)를 거치지 않고 직접 부를 수도 있으므로
--        여기서도 모양 검사 · 글자 수 · 5000명 상한을 다시 건다.
create or replace function public.join_waitlist(p_contact text, p_kind text, p_role text, p_note text, p_source text) returns text
language plpgsql security definer set search_path = public as $$
declare
  k text; c text := trim(coalesce(p_contact, '')); existed boolean;
begin
  if p_kind = 'email' then
    if c !~ '^[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,24}$' or length(c) > 254 then raise exception 'bad_contact'; end if;
    k := lower(c);
  elsif p_kind = 'phone' then
    k := regexp_replace(c, '\D', '', 'g');
    if k !~ '^01[016789][0-9]{7,8}$' then raise exception 'bad_contact'; end if;
  else
    raise exception 'bad_contact';
  end if;
  if coalesce(p_role, '') not in ('입시생', '배우', '창작자', '감독·연출', '작가', '기타') then p_role := '기타'; end if;
  if coalesce(p_source, '') not in ('', '인스타그램 피드', '릴스·쇼츠', '지인 추천', '기타') then p_source := ''; end if;
  p_note := left(regexp_replace(coalesce(p_note, ''), '\s+', ' ', 'g'), 200);

  existed := exists (select 1 from waitlist where contact_key = k);
  if not existed and (select count(*) from waitlist) >= 5000 then return 'full'; end if;
  insert into waitlist (contact_key, contact, kind, role, note, source)
  values (k, c, p_kind, p_role, trim(p_note), coalesce(p_source, ''))
  on conflict (contact_key) do update
    set role = excluded.role, note = excluded.note, source = excluded.source, updated_at = now();
  return case when existed then 'updated' else 'new' end;
end $$;

-- 함수 권한: 기본으로 누구나 부를 수 있게 열려 있는 것을 닫고, 필요한 사람에게만
revoke all on function public.my_trial() from public, anon;
revoke all on function public.reserve_ai(text, text) from public, anon;
revoke all on function public.refund_ai(bigint) from public, anon;
revoke all on function public.join_waitlist(text, text, text, text, text) from public;
grant execute on function public.my_trial() to authenticated;
grant execute on function public.reserve_ai(text, text) to authenticated;
grant execute on function public.refund_ai(bigint) to authenticated;
grant execute on function public.join_waitlist(text, text, text, text, text) to anon, authenticated;


-- ───────────────────────── 7. 관리자 이메일 넣기 (따로 한 번 실행) ─────────────────────────
-- 아래 줄의 앞 '-- ' 를 지우고, 따옴표 안에 관리자 이메일(소문자)을 넣어 실행하세요.
-- 이 줄을 고친 채로 저장하거나 GitHub에 올리지 마세요.
-- insert into public.admins (email) values ('관리자이메일@example.com') on conflict do nothing;
