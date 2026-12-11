# 구글 로그인 설정

코드는 들어가 있어요. 아래 환경변수를 넣으면 로그인 화면과 계정 화면에 '구글로 시작하기' 버튼이 나타나요.

## 1. 구글 클라우드 콘솔

1. https://console.cloud.google.com → 프로젝트 만들기 (예: moneymoney)
2. **API 및 서비스 → OAuth 동의 화면**
   - 사용자 유형: 외부
   - 앱 이름: 머니머니, 지원 이메일: 운영 메일
   - 앱 홈페이지: https://asset-proxy-uhid.vercel.app
   - 개인정보처리방침: https://asset-proxy-uhid.vercel.app/privacy.html
   - 서비스 약관: https://asset-proxy-uhid.vercel.app/terms.html
   - 범위: `openid`, `email`, `profile` (민감하지 않은 범위라 심사 없음)
   - 게시 상태를 **프로덕션**으로 (테스트 상태면 등록한 테스트 사용자만 로그인돼요)
3. **사용자 인증 정보 → 사용자 인증 정보 만들기 → OAuth 클라이언트 ID**
   - 애플리케이션 유형: **웹 애플리케이션**
   - 승인된 리디렉션 URI: `https://asset-proxy-uhid.vercel.app/auth/google`
4. 만들어진 **클라이언트 ID**와 **클라이언트 보안 비밀번호**를 복사

## 2. Vercel 환경변수

| 이름 | 값 |
|---|---|
| `GOOGLE_CLIENT_ID` | 클라이언트 ID |
| `GOOGLE_CLIENT_SECRET` | 클라이언트 보안 비밀번호 (Sensitive 로) |

넣고 다시 배포하면 버튼이 보여요.

## 동작

- 웹: 구글 화면 → `/auth/google` → 머니머니로 돌아와 로그인
- 안드로이드·아이폰 앱: 구글은 앱 안 웹뷰 로그인을 막아서, 카카오처럼 바깥 브라우저에서 로그인하고 앱으로 돌아오면 로그인돼요
- 아이폰 앱에서는 Apple 로그인이 준비되기 전까지 카카오·구글 버튼을 숨겨요 (App Store 심사 4.8)

## 이메일 가입

닫혀 있어요. 다시 열려면 Vercel 환경변수 `EMAIL_SIGNUP=1` (화면의 이메일 폼은 숨겨져 있어서 코드도 같이 바꿔야 해요).
