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

    /// 결제마다 '완료'를 눌러야 하는 창이 뜨지 않게, 잘 되면 아무것도 띄우지 않고 끝낸다.
    /// 다시 연결해야 하는 경우에만 알려 준다 (사용자가 고칠 수 있는 문제라서).
    func perform() async throws -> some IntentResult {
        let key = KeyStore.key
        guard key.count > 10 else { throw RecordError.notLinked }
        var c = URLComponents(url: Server.base.appendingPathComponent("api/sms"), resolvingAgainstBaseURL: false)!
        c.queryItems = [URLQueryItem(name: "k", value: key)]
        var req = URLRequest(url: c.url!, timeoutInterval: 25)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: ["text": text, "source": "ios-intent"])
        guard let (data, res) = try? await URLSession.shared.data(for: req) else { return .result() }
        let code = (res as? HTTPURLResponse)?.statusCode ?? 0
        let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        if code == 201, let tx = obj?["transaction"] as? [String: Any] { Snapshot.spend(tx); WidgetCenter.shared.reloadAllTimelines() }
        if code == 401 || code == 403 { throw RecordError.unlinked }
        return .result()
    }
}

enum RecordError: Error, CustomLocalizedStringResourceConvertible {
    case notLinked, unlinked
    var localizedStringResource: LocalizedStringResource {
        switch self {
        case .notLinked: return "머니머니 앱에서 먼저 자동 기록을 연결해 주세요."
        case .unlinked: return "연결이 끊겼어요. 머니머니 앱에서 다시 연결해 주세요."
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
