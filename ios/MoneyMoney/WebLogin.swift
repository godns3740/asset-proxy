import AuthenticationServices
import UIKit

/// 카카오·구글 로그인을 앱 안 로그인 창(ASWebAuthenticationSession)으로 열어요.
/// Safari로 내보내지 않아서 돌아오는 과정이 없고, 결과 화면의 '머니머니 앱으로 돌아가기'(gagyebu://)를 누르거나
/// 웹 화면이 로그인 결과를 받아 close()를 부르면 창이 닫혀요.
@MainActor
final class WebLogin: NSObject, ASWebAuthenticationPresentationContextProviding {
    private var session: ASWebAuthenticationSession?

    func start(_ url: URL, done: @escaping () -> Void) {
        session?.cancel()
        let s = ASWebAuthenticationSession(url: url, callbackURLScheme: "gagyebu") { [weak self] _, _ in
            Task { @MainActor in self?.session = nil; done() }
        }
        s.presentationContextProvider = self
        s.prefersEphemeralWebBrowserSession = false   // 카카오 로그인 상태를 Safari와 같이 써서 다음엔 바로 로그인
        session = s
        if !s.start() { session = nil; UIApplication.shared.open(url) }   // 창을 못 띄우면 예전처럼 Safari로
    }

    func close() {
        session?.cancel()
        session = nil
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first ?? ASPresentationAnchor()
    }
}
