-- 회원가입·로그인·함께 쓰기(초대) 준비
-- Supabase → SQL Editor 에 붙여 넣고 Run. 여러 번 실행해도 안전합니다.

-- 1) 계정 (비밀번호는 scrypt 해시만 저장)
create table if not exists app_users (
  id uuid primary key default gen_random_uuid(),
  email text unique not null,
  pw_hash text not null,
  owner text unique not null,          -- 데이터 표들의 owner 값 (기존 사용자는 '규원', '성재' 등)
  created_at timestamptz default now()
);

-- 2) 로그인·단축어 토큰 (원문은 저장하지 않고 sha256 해시만)
create table if not exists app_tokens (
  token_hash text primary key,
  owner text not null,
  kind text not null default 'login',  -- login: 앱 로그인, sms: 단축어(문자 기록 전용)
  label text,
  created_at timestamptz default now(),
  last_used_at timestamptz
);
create index if not exists app_tokens_owner on app_tokens (owner);

-- 3) 함께 쓰기 초대 코드
create table if not exists app_invites (
  code text primary key,
  household text not null,
  created_by text not null,
  expires_at timestamptz not null,
  used_by text,
  used_at timestamptz
);

-- 4) 같은 그룹(household) 사람끼리만 서로 데이터를 볼 수 있음
alter table profiles add column if not exists household text;
-- 기존 두 사람은 한 그룹으로 (이름이 다르면 바꿔서 실행)
update profiles set household = 'h-first' where owner in ('규원', '성재') and household is null;

-- 5) 브라우저용 공개 키로는 이 표들에 접근 못 하게 (서버는 service key 로 접근)
alter table app_users enable row level security;
alter table app_tokens enable row level security;
alter table app_invites enable row level security;
