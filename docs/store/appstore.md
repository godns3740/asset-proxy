# 앱스토어 등록 자료

App Store Connect(appstoreconnect.apple.com)에 그대로 붙여 넣을 수 있게 정리했어요.
〔 〕 표시는 직접 채워야 하는 칸이에요. 앱 코드는 `ios/`, 빌드는 GitHub Actions 에서 해요.

---

## 0. 준비물 (직접 해야 하는 것)

1. **Apple Developer Program 가입** (연 129,000원). 사업자로 내려면 '조직'으로 가입 → **D-U-N-S 번호** 필요 (무료, 1~2주). 개인으로 가입하면 판매자 이름이 본명으로 보여요
2. App Store Connect → **나의 앱 → ＋ 새로운 앱**
   - 플랫폼 iOS · 이름 `머니머니 - 알아서 쌓이는 가계부` · 기본 언어 한국어
   - 번들 ID `app.gagyebu` (Certificates, Identifiers & Profiles → Identifiers 에서 먼저 등록, App Groups 등 추가 기능은 필요 없음)
   - SKU `moneymoney-ios`
3. **API 키** — 사용자 및 액세스 → 통합 → App Store Connect API → 팀 키 생성 (권한: 앱 관리)
   - 내려받은 `AuthKey_XXXX.p8` 은 한 번만 받을 수 있어요. 안전한 곳에 보관
4. GitHub 저장소 → Settings → Secrets and variables → Actions 에 4개 등록 (채팅에 붙여 넣지 마세요)
   | 이름 | 값 |
   |---|---|
   | `APPLE_TEAM_ID` | 멤버십 페이지의 팀 ID (10자리) |
   | `APPSTORE_API_KEY_ID` | 키 ID |
   | `APPSTORE_ISSUER_ID` | 발급자 ID (키 목록 위쪽) |
   | `APPSTORE_API_KEY_P8_BASE64` | 맥 터미널에서 `base64 -i AuthKey_XXXX.p8 \| pbcopy` 한 값 |
5. Actions → **iOS release upload** → Run workflow → 10분쯤 뒤 TestFlight 에 빌드가 보여요
6. TestFlight 로 내 아이폰에 설치해서 확인 → 아래 내용 채우고 **심사에 제출**

---

## 1. 앱 정보

| 항목 | 내용 |
|---|---|
| 이름 (30자) | 머니머니 - 알아서 쌓이는 가계부 |
| 부제 (30자) | 월급날 기준, 이번 달 쓸 돈 알려 줘요 |
| 카테고리 | 금융 (보조: 라이프스타일) |
| 연령 등급 | 4+ (설문 모두 '없음', 도박·의료 아님) |
| 저작권 | 2026 머니머니 |
| 지원 URL | https://asset-proxy-uhid.vercel.app/terms.html |
| 마케팅 URL | https://asset-proxy-uhid.vercel.app |
| 개인정보 처리방침 URL | https://asset-proxy-uhid.vercel.app/privacy.html |
| 가격 | 무료 |
| 앱 내 구입 | 소모품 3개 — 숨기기 5회 4,400원, AI 토큰 50만 11,000원, 150만 29,000원 (아래 6번, `payments.md`) |
| 수출 규정 | 암호화: 표준 HTTPS 만 사용 → Info.plist 에 `ITSAppUsesNonExemptEncryption = NO` 넣어 둠 (제출 때 질문 안 나옴) |

**프로모션 텍스트 (170자)**
```
결제하면 알아서 기록되고, 월급날까지 하루에 얼마 써도 되는지 바로 알려 드려요. 짝꿍과 함께 쓰는 가계부.
```

**키워드 (100자, 쉼표로 구분, 띄어쓰기 없이)**
```
가계부,예산,지출,용돈,월급,커플,자동,고정지출,절약,소비,저축,카드,문자,돈관리,부부,생활비,재테크
```

**설명 (4000자)**
```
머니머니는 결제할 때마다 가계부를 열 필요가 없어요.
은행·카드 문자가 오면 알아서 기록되고, 이번 달 얼마 더 써도 되는지 바로 알려 드려요.

■ 이번 달 쓸 수 있는 돈
월급날부터 다음 월급날까지를 한 달로 계산해요. 월급에서 고정지출과 남기고 싶은 돈을 빼고, 남은 날로 나눠 하루에 얼마 써도 되는지 보여 드려요.

■ 결제하면 알아서 기록
아이폰 단축어 자동화에 머니머니의 '은행 문자 기록' 동작을 한 번만 연결해 두면, 은행·카드 문자가 올 때마다 날짜·금액·가게를 읽어서 자동으로 넣어요. 앱 안에서 순서대로 안내해 드려요.

■ 애매한 건 한 번만 물어봐요
어디서 쓴 건지 알 수 없는 결제(간편결제, 쇼핑몰, 사람에게 보낸 돈 등)만 '확인' 탭에 모아요. 한 번 정리하면 다음부터는 알아서 분류해요.

■ 고정지출은 미리 빼고
월세·관리비·통신비·구독·보험을 등록하면 쓸 수 있는 돈에서 미리 빼 두고, 이번 달 빠져나갔는지 보여 드려요.

■ 남길 돈 목표
이번 달 남기고 싶은 돈을 정하면, 지키고 있는지 돼지 저금통이 알려 줘요.

■ 말로 고치고, 사진으로 넣고
"어제 쿠팡은 생활비야"처럼 말하면 찾아서 고쳐 드려요. 은행·카드 앱 화면을 캡처해서 올리면 내역을 읽어서 넣어요.

■ 짝꿍과 함께
초대 코드로 짝꿍을 연결하면 서로의 가계부를 볼 수 있어요. 둘이 쓴 돈을 카테고리별로 비교해요.

■ 개인정보
- 문자와 캡처는 읽어서 거래 내용만 저장하고, 원문과 이미지는 저장하지 않아요.
- 앱은 문자함을 직접 읽지 않아요. 어떤 문자를 보낼지는 내가 단축어에서 정해요.
- 회원 탈퇴하면 모든 데이터를 바로 지워요.
```

**이번 버전의 새로운 기능** (첫 버전은 입력하지 않아도 돼요)
```
머니머니 아이폰 앱이 나왔어요.
```

---

## 2. 스크린샷

| 크기 | 파일 |
|---|---|
| 6.9형 (1320×2868) — 필수 | `appstore-1-home.png` ~ `appstore-7-goal.png` |

6.9형만 올리면 작은 화면용은 알아서 줄여서 써요. `node docs/store/make-shots.cjs` 로 다시 만들 수 있어요.
아이패드는 지원하지 않아요 (아이폰 전용, `TARGETED_DEVICE_FAMILY = 1`).

---

## 3. 앱 개인정보 보호 (App Privacy) 답변

**데이터를 수집하나요?** 예 · **추적(Tracking)?** 아니요 (광고·분석 SDK 없음)

| 데이터 유형 | 사용자와 연결 | 추적 | 목적 |
|---|---|---|---|
| 연락처 정보 › 이메일 주소 | 예 | 아니요 | 앱 기능 |
| 연락처 정보 › 이름 (이름 또는 별명) | 예 | 아니요 | 앱 기능 |
| 금융 정보 › 기타 금융 정보 (거래내역·자산·고정지출) | 예 | 아니요 | 앱 기능 |
| 사용자 콘텐츠 › 사진 (캡처 올리기, 읽은 뒤 저장 안 함) | 예 | 아니요 | 앱 기능 |
| 사용자 콘텐츠 › 기타 사용자 콘텐츠 (은행 문자 내용, 채팅, 문의) | 예 | 아니요 | 앱 기능, 고객 지원 |
| 식별자 › 사용자 ID (카카오 회원번호·Apple 사용자 ID, 그걸로 로그인한 경우) | 예 | 아니요 | 앱 기능 |
| 구매 항목 › 구매 내역 (앱 내 구입한 상품·금액) | 예 | 아니요 | 앱 기능 |
| 위치, 연락처, 검색 기록, 건강, 진단 | 수집 안 함 | – | – |

앱 안의 `PrivacyInfo.xcprivacy`(개인정보 매니페스트)도 같은 내용으로 넣어 뒀어요.

---

## 4. 심사 정보 (App Review Information)

- 로그인 필요: 예 → 심사용 계정
  - 사용자 이름: 〔심사용 이메일〕
  - 암호: 〔심사용 비밀번호〕
  - 앱 로그인 화면 아래 작은 **이메일로 로그인** 링크로 들어가요 (카카오·Apple 계정은 심사자에게 줄 수 없어서 이메일 계정을 씀)
  - 계정에 예시 내역·고정지출 몇 개를 넣어 두고, 온보딩은 끝낸 상태로 두세요
- 연락처: 〔이름〕 · 〔전화번호〕 · moneymoney.support@gmail.com
- **메모** (영어로 써 두면 심사가 빨라요)

```
MoneyMoney is a personal budgeting app for Korean users. It calculates how much you can spend until your next payday.

Native features beyond the web content:
- App Intent "은행 문자 기록" (Record bank message). Users add it to a Shortcuts personal automation
  (Message contains "Web발신" → Run Immediately → MoneyMoney "은행 문자 기록" with Shortcut Input).
  Korean banks and card companies send a text message for every transaction, so purchases are recorded automatically.
  The app never reads the Messages database; the user chooses what to pass in the Shortcuts app.
- Home screen / lock screen widget showing how much the user can spend today.
- Sign in with Apple (native) is offered next to Kakao login.

Login:
- On the login screen, tap the small "이메일로 로그인" (Log in with email) link under the buttons,
  then enter the demo account above. Sign in with Apple also works and creates a new empty account.

How to test without a Korean bank account:
1. Log in with the demo account above (it already has sample transactions).
2. More (더보기) → 가계부 설정 → "월급날 · 통장 · 문자 연결" → go to the "단축어 연결" step.
   The device is linked automatically ("이 기기 연결됨"). If it says already connected, tap "다시 설정하기".
3. Open Shortcuts → + → search "머니머니" → "은행 문자 기록" → set text to:
   [Web발신] 신한카드(1234)승인 12,000원 일시불 12/11 12:30 스타벅스
4. Run it. It runs silently (no dialog) and the transaction appears in the app's 내역 tab within a few seconds.
   For the real setup, the app shows a 16-step picture guide and a connection test
   (send "[Web발신] 머니머니 연결 테스트" to yourself; this test message is not recorded).

Account deletion: More (더보기) → 계정 → 회원 탈퇴.
(아래 앱 내 구입 4줄은 상품을 이번 버전과 같이 제출할 때만 넣으세요. 결제를 아직 안 열면 지우고 보내요.)
In-app purchases (consumables): 숨기기 5회 (hide5), AI 토큰 50만 (ai_m), AI 토큰 150만 (ai_l).
- hide5: 더보기 (More) → "짝꿍 몰래 숨기기" → "더 채우기" → "4,400원 결제하기".
- AI tokens: AI tab → "AI 토큰" chip (top right) → choose a pack → "결제하기".
Purchases are verified on our server (signed transaction) before credits are granted.
```

---

## 5. 심사에서 걸릴 수 있는 것과 대비

| 지침 | 위험 | 대비 |
|---|---|---|
| 4.2 최소 기능 (웹 감싸기) | 웹사이트를 그대로 보여 주는 앱은 반려될 수 있어요 | 단축어 동작(App Intent)으로 문자 자동 기록 — 웹으로는 못 하는 기능. 메모에 테스트 방법을 적어 둠 |
| 4.8 로그인 서비스 | 카카오 로그인을 쓰면 'Sign in with Apple' 같은 대안도 있어야 해요 | **Apple로 로그인**을 카카오보다 위에 둬요 (`apple-login.md`). Apple 설정 전에는 아이폰 앱에서 카카오 버튼을 숨기고 이메일 로그인만 보여 줘요 |
| 3.1.1 앱 내 구입 | 디지털 상품(숨기기 횟수, AI 토큰)을 앱 밖 결제로 팔면 반려 | 아이폰 앱 안에서는 StoreKit 가격만 보여 주고, 웹 결제 안내·링크는 없어요. 결제를 켜기 전(`PAY_ON`)에는 버튼을 모두 숨겨요 |
| 3.1.3 여러 플랫폼 | 다른 곳에서 산 디지털 상품을 앱에서 쓰게 하면 조건이 붙어요 | 웹 결제는 없어요. 아이폰·안드로이드 스토어에서만 팔아요 |
| 5.1.1 계정 삭제 | 앱 안에서 탈퇴할 수 있어야 해요 | 더보기 → 계정 → 회원 탈퇴 있음 |
| 2.1 완성도 | 심사 중 서버가 멈추거나 빈 화면 | 심사 기간엔 Vercel·Supabase 상태 확인. 웹 프로세스가 죽으면 앱이 자동으로 다시 불러와요 |

---

## 6. 앱 안 결제

**StoreKit 앱 내 구입**으로 만들어 뒀어요 (소모품 3개). 서버가 애플 서명을 확인하고 횟수·토큰을 채워요. 가격 계산, 설정 순서, 체크리스트는 [`payments.md`](payments.md) 에 있어요.

---

## 7. 출시 전 체크리스트

- [ ] Apple Developer Program 가입 (조직이면 D-U-N-S 먼저)
- [ ] 번들 ID `app.gagyebu` 등록 · App Store Connect 앱 만들기
- [ ] API 키 → GitHub Secrets 4개
- [ ] Actions → **iOS build check** 초록불 확인 (ios/ 를 바꾸면 자동 실행)
- [ ] Actions → **iOS release upload** → TestFlight
- [ ] 내 아이폰에서: 로그인, 자동화 만들기, 은행 문자 한 번 받아 보기, 캡처 올리기, 탈퇴 메뉴 확인
- [ ] 심사용 계정 (예시 내역 몇 개 넣어 두기)
- [ ] 개인정보처리방침 〔저장 지역〕 채우기
- [ ] Apple로 로그인 설정 (`apple-login.md`)
- [ ] 앱 내 구입 준비 (`payments.md` 체크리스트) — 첫 버전과 같이 제출
- [ ] 스크린샷 · 설명 · 개인정보 답변 · 심사 메모 입력 → 제출
