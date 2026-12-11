# Apple로 로그인 설정

코드는 다 들어가 있어요. 아래 설정을 마치고 Vercel 환경변수를 넣으면 버튼이 저절로 보여요 (그 전에는 숨겨져 있어요).
- 웹·안드로이드 앱: 로그인 화면과 더보기 → 계정에 'Apple로 계속하기'
- 아이폰 앱: 네이티브 Apple 로그인 창. Apple 로그인이 켜지면 **아이폰 앱에서도 카카오 로그인이 다시 보여요** (심사 4.8)
- 탈퇴하거나 연결을 끊으면 Apple 쪽 연결도 해제해요 (심사 5.1.1)

Apple Developer 승인 메일이 온 뒤에 할 수 있어요.

## 1. App ID 에 기능 켜기
developer.apple.com → Certificates, Identifiers & Profiles → **Identifiers**
1. ＋ → App IDs → App → Bundle ID `app.gagyebu` (이미 있으면 그걸 눌러요)
2. Capabilities 에서 **Sign In with Apple**, **App Groups** 체크 → 저장
3. Identifiers 오른쪽 위 목록을 **App Groups** 로 바꾸고 ＋ → `group.app.gagyebu` (위젯이 숫자를 같이 봐요)
4. 다시 `app.gagyebu` → App Groups → Configure → `group.app.gagyebu` 체크
5. 위젯용 App ID `app.gagyebu.widget` 도 만들고 App Groups 에 같은 그룹 체크
   (GitHub Actions 의 자동 서명이 만들어 주기도 해요. 업로드 때 그룹 오류가 나면 이 단계를 직접 해 주세요)

## 2. 웹 로그인용 Services ID
1. Identifiers → ＋ → **Services IDs** → 설명 `머니머니 웹 로그인`, Identifier `app.gagyebu.signin`
2. 만든 뒤 눌러서 **Sign In with Apple** 체크 → Configure
   - Primary App ID: `app.gagyebu`
   - Domains: `asset-proxy-uhid.vercel.app`
   - Return URLs: `https://asset-proxy-uhid.vercel.app/auth/apple`
3. 저장

## 3. 키 만들기
1. **Keys** → ＋ → 이름 `머니머니 Apple 로그인` → **Sign in with Apple** 체크 → Configure → Primary App ID `app.gagyebu`
2. 만들고 `AuthKey_XXXXXXXXXX.p8` 내려받기 (한 번만 받을 수 있어요). 키 ID(10자리)를 적어 둬요

## 4. Vercel 환경변수 (모두 Sensitive/Secret, 채팅에 붙여 넣지 마세요)
| 이름 | 값 |
|---|---|
| `APPLE_TEAM_ID` | 팀 ID (Membership 페이지) |
| `APPLE_KEY_ID` | 3번 키 ID |
| `APPLE_PRIVATE_KEY` | `.p8` 파일을 메모장으로 열어 `-----BEGIN PRIVATE KEY-----` 부터 끝까지 전부 |
| `APPLE_SERVICES_ID` | `app.gagyebu.signin` |

넣고 다시 배포하면 끝이에요. `APPLE_SERVICES_ID` 없이 앞의 셋만 있으면 아이폰 앱 네이티브 로그인만 켜져요.

## 5. 확인
- 웹(사파리)에서 'Apple로 계속하기' → 가입 → 더보기 → 계정에 'Apple로 로그인 중'
- 더보기 → 계정 → 'Apple로 로그인할 수 있게 연결하기' 로 기존 계정에 연결
- 아이폰 설정 → Apple ID → 암호 및 보안 → 'Apple로 로그인' 목록에 머니머니가 보이면 정상

## 알아 둘 점
- 같은 이메일의 기존 계정이 있어도 **자동으로 합치지 않아요** (남이 미리 만든 계정에 들어가는 일을 막으려고). 기존 계정에서 '연결하기'를 눌러 주세요.
- 이메일 가리기를 고른 사람은 `@privaterelay.appleid.com` 주소가 보여요. 지금은 Apple 로그인 사용자에게 메일을 보내지 않아서 따로 설정할 건 없어요.
