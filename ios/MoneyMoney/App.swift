import SwiftUI

/// 머니머니 iOS 앱: 가계부 웹 화면을 앱 안에서 보여 주고,
/// 단축어 '은행 문자 기록' 동작으로 은행·카드 문자를 가계부에 보낸다.
enum Server {
    static let base = URL(string: "https://asset-proxy-uhid.vercel.app")!
    static var host: String { base.host ?? "" }
}

@main
struct MoneyMoneyApp: App {
    @StateObject private var web = WebModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            WebScreen(model: web)
                .ignoresSafeArea()
                .background(Color(red: 0x10 / 255, green: 0x10 / 255, blue: 0x14 / 255))
                .preferredColorScheme(.dark)
                .onOpenURL { web.open(url: $0) }
                .onChange(of: phase) { _, p in if p == .active { web.resumed() } }
        }
    }
}
