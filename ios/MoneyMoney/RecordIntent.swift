import AppIntents
import Foundation
import WidgetKit

/// 단축어 동작 '은행 문자 기록': 받은 문자 내용을 가계부 서버로 보내서 기록한다.
/// 단축어 앱 → 자동화 → 메시지(내용에 'Web발신' 포함) → 즉시 실행 → 이 동작(입력: 단축어 입력)
struct RecordBankMessage: AppIntent {
    static let title: LocalizedStringResource = "은행 문자 기록"
    static let description = IntentDescription("은행·카드 문자를 머니머니 가계부에 기록해요.")
    static let openAppWhenRun = false

    @Parameter(title: "문자 내용", inputOptions: String.IntentInputOptions(multiline: true))
    var text: String

    static var parameterSummary: some ParameterSummary { Summary("\(\.$text) 머니머니에 기록") }

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let key = KeyStore.key
        guard key.count > 10 else {
            return .result(dialog: "머니머니 앱에서 먼저 자동 기록을 연결해 주세요.")
        }
        var c = URLComponents(url: Server.base.appendingPathComponent("api/sms"), resolvingAgainstBaseURL: false)!
        c.queryItems = [URLQueryItem(name: "k", value: key)]
        var req = URLRequest(url: c.url!, timeoutInterval: 25)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: ["text": text, "source": "ios-intent"])
        do {
            let (data, res) = try await URLSession.shared.data(for: req)
            let code = (res as? HTTPURLResponse)?.statusCode ?? 0
            let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            let msg = (obj?["message"] as? String) ?? (obj?["error"] as? String)
            if code == 201, let tx = obj?["transaction"] as? [String: Any] { Snapshot.spend(tx); WidgetCenter.shared.reloadAllTimelines() }
            if code == 401 || code == 403 { return .result(dialog: "연결이 끊겼어요. 머니머니 앱에서 다시 연결해 주세요.") }
            return .result(dialog: IntentDialog(stringLiteral: msg ?? (code < 300 ? "기록했어요" : "기록하지 못했어요")))
        } catch {
            return .result(dialog: "인터넷 연결을 확인해 주세요.")
        }
    }
}

struct MoneyMoneyShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: RecordBankMessage(),
            phrases: ["\(.applicationName)에 은행 문자 기록", "\(.applicationName) 문자 기록"],
            shortTitle: "은행 문자 기록",
            systemImageName: "wonsign.circle"
        )
    }
}
