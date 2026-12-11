# 머니머니 iOS 앱

가계부 웹 화면(https://asset-proxy-uhid.vercel.app)을 앱 안에서 보여 주는 얇은 앱이에요.
웹만으로는 할 수 없는 것 하나를 더해요: **단축어 동작 '은행 문자 기록'**.
아이폰 단축어 자동화(메시지에 'Web발신' 포함 → 즉시 실행)가 이 동작으로 문자를 넘기면 가계부에 기록돼요.

- 번들 ID `app.gagyebu` · iOS 17 이상 · 아이폰 세로 화면
- `MoneyMoney/WebView.swift` — WKWebView, `window.GagyebuApp` (안드로이드 앱과 같은 이름, `platform()` 만 `'ios'`)
- `MoneyMoney/RecordIntent.swift` — App Intent: `POST /api/sms?k=키` `{text, source:'ios-intent'}`
- `MoneyMoney/KeyStore.swift` — 문자 키 (웹 화면의 '연결하기'가 넣어 줌)
- 웹 쪽: `IN_IOS_APP` 이면 카카오 로그인·앱 안 결제 버튼을 숨기고(심사 4.8·3.1.1), 연결 안내를 이 동작 기준으로 보여 줘요.

## 빌드
- 맥에서: `brew install xcodegen && cd ios && xcodegen` → `MoneyMoney.xcodeproj` 열기 → Signing 에서 팀 고르기
- 맥 없이: GitHub Actions
  - **iOS build check** — ios/ 가 바뀌면 자동으로 서명 없이 빌드해 봐요
  - **iOS release upload** — 서명해서 TestFlight 로 올려요 (Secrets 4개 필요, docs/store/appstore.md 참고)
