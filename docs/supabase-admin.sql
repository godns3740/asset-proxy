-- 문의하기 · 기록 못 한 알림 · 운영자 화면 준비
-- Supabase → SQL Editor 에 붙여 넣고 Run. 여러 번 실행해도 안전합니다.

-- 1) 문의(ask)와 기록 못 한 알림(missed)
create table if not exists app_feedback (
  id bigint generated always as identity primary key,
  owner text not null,
  kind text not null,                  -- ask: 문의, missed: 자동 기록에 실패한 알림
  body text,                           -- 문의 내용 / 계좌번호 등 숫자를 가린 알림 글자
  meta jsonb not null default '{}',    -- 보낸 앱, 실패 이유 등
  shared boolean not null default false, -- missed: 사용자가 '운영자에게 알려주기'를 눌렀을 때만 true (운영자는 이것만 봄)
  status text not null default 'open', -- open | done
  reply text,                          -- 운영자 답변
  seen boolean not null default true,  -- 답변을 사용자가 아직 안 봤으면 false
  created_at timestamptz not null default now(),
  replied_at timestamptz
);
create index if not exists app_feedback_owner on app_feedback (owner, kind, created_at desc);
create index if not exists app_feedback_admin on app_feedback (kind, status, created_at desc);
alter table app_feedback enable row level security;

-- 2) 회원별 내역 개수 (운영자 화면용. 내역 내용은 보여 주지 않고 개수·마지막 날짜만)
create or replace view admin_tx_stats as
  select owner, count(*)::int as tx_count, max(date) as last_date from transactions group by owner;
revoke all on admin_tx_stats from anon, authenticated;

-- 3) 회원별 가입일 (예전 데이터에 없으면 지금으로 채워짐)
alter table profiles add column if not exists created_at timestamptz default now();
