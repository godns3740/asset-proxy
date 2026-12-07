-- 카드별 사용 금액 · 은행별 알림 확인 · 문자/앱 알림 중복 방지 준비
-- Supabase → SQL Editor 에 붙여 넣고 Run. 여러 번 실행해도 안전합니다.
alter table transactions add column if not exists card text;    -- 결제한 카드 (예: '삼성카드 (1234)', '카카오뱅크 체크')
alter table transactions add column if not exists source text;  -- 알림을 보낸 은행·카드·페이 (예: '카카오뱅크', '현대카드')
alter table transactions add column if not exists via text;     -- 받은 경로: 'sms' 문자, 'push' 앱 알림
create index if not exists transactions_owner_date on transactions (owner, date);
