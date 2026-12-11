-- 결제 기록: 같은 구매를 두 번 지급하지 않게 (id = 'apple:거래ID' | 'google:주문번호' | 'web:결제키')
-- Supabase → SQL Editor 에서 한 번 실행
create table if not exists app_purchases (
  id text primary key,
  owner text not null,
  platform text not null,          -- apple | google | web
  product text not null,           -- hide5 | ai_m | ai_l
  amount integer,                  -- 결제 금액(원), 알 때만
  env text,                        -- Sandbox / Production / test
  raw jsonb,
  created_at timestamptz default now(),
  refunded_at timestamptz
);
create index if not exists app_purchases_owner on app_purchases (owner);
alter table app_purchases enable row level security;   -- 서버(service role)만 읽고 써요
