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

/// 단축어 동작 '지갑 결제 기록': 단축어 앱 → 자동화 → 거래(지갑 앱으로 결제할 때) → 즉시 실행 → 이 동작.
/// 애플 규칙상 동작 이름·설명·문구에 'Apple'을 넣을 수 없어요.
/// 금액·판매자·카드 또는 패스를 '단축어 입력'에서 골라 넣어요. 문자를 기다리지 않고 결제하자마자 기록돼요.
struct RecordWalletPay: AppIntent {
    static let title: LocalizedStringResource = "지갑 결제 기록"
    static let description = IntentDescription("지갑 앱으로 결제하면 머니머니 가계부에 바로 기록해요.")
    static let openAppWhenRun = false

    @Parameter(title: "금액") var amount: String
    @Parameter(title: "가게") var merchant: String?
    @Parameter(title: "카드") var card: String?

    static var parameterSummary: some ParameterSummary { Summary("\(\.$merchant)에서 \(\.$card)로 \(\.$amount) 결제 머니머니에 기록") }

    func perform() async throws -> some IntentResult {
        let key = KeyStore.key
        guard key.count > 10 else { throw RecordError.notLinked }
        var c = URLComponents(url: Server.base.appendingPathComponent("api/sms"), resolvingAgainstBaseURL: false)!
        c.queryItems = [URLQueryItem(name: "k", value: key)]
        var req = URLRequest(url: c.url!, timeoutInterval: 25)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: ["source": "applepay", "amount": amount, "merchant": merchant ?? "", "card": card ?? ""])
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
        AppShortcut(
            intent: RecordWalletPay(),
            phrases: ["\(.applicationName)에 지갑 결제 기록"],
            shortTitle: "지갑 결제 기록",
            systemImageName: "creditcard"
        )
    }
}
