import AuthenticationServices
import UIKit

/// 네이티브 'Apple로 로그인' 창. 결과는 웹 화면의 window.onAppleNative 로 넘겨요.
@MainActor
final class AppleLogin: NSObject, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    private var done: (([String: Any]) -> Void)?

    func start(_ done: @escaping ([String: Any]) -> Void) {
        self.done = done
        let req = ASAuthorizationAppleIDProvider().createRequest()
        req.requestedScopes = [.fullName, .email]
        let c = ASAuthorizationController(authorizationRequests: [req])
        c.delegate = self
        c.presentationContextProvider = self
        c.performRequests()
    }

    func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first ?? ASPresentationAnchor()
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization auth: ASAuthorization) {
        guard let c = auth.credential as? ASAuthorizationAppleIDCredential,
              let tok = c.identityToken.flatMap({ String(data: $0, encoding: .utf8) }) else {
            finish(["error": "Apple 로그인 정보를 받지 못했어요"]); return
        }
        var out: [String: Any] = ["idToken": tok]
        if let code = c.authorizationCode.flatMap({ String(data: $0, encoding: .utf8) }) { out["code"] = code }
        // 이름은 처음 로그인할 때만 와요
        if let n = c.fullName, (n.givenName ?? n.familyName) != nil {
            out["name"] = ["givenName": n.givenName ?? "", "familyName": n.familyName ?? ""]
        }
        finish(out)
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        let cancelled = (error as? ASAuthorizationError)?.code == .canceled
        finish(cancelled ? ["cancelled": true] : ["error": "Apple 로그인에 실패했어요"])
    }

    private func finish(_ r: [String: Any]) { done?(r); done = nil }
}
