import Foundation
import Security

/// 문자 기록용 키 (가계부 서버가 만들어 준 값). 앱과 단축어 동작이 같이 쓴다.
enum KeyStore {
    private static let name = "sms_key"
    static var key: String {
        get { UserDefaults.standard.string(forKey: name) ?? "" }
        set { UserDefaults.standard.set(newValue, forKey: name) }
    }
    static var linked: Bool { key.count > 10 }
}

/// 로그인 키 백업 (키체인). 웹뷰 저장소(localStorage)는 앱을 바로 끄면 저장이 덜 되거나 지워질 수 있어서,
/// 웹 화면이 로그인할 때 여기에도 넣어 두고, 앱을 켤 때 웹 저장소가 비어 있으면 되살려요.
/// 로그아웃(또는 서버가 401)하면 웹 화면이 빈 값을 보내서 같이 지워져요.
enum LoginStore {
    private static let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "app.gagyebu.login",
        kSecAttrAccount as String: "token",
    ]
    static var token: String {
        get {
            var q = query
            q[kSecReturnData as String] = true
            q[kSecMatchLimit as String] = kSecMatchLimitOne
            var out: AnyObject?
            guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return "" }
            return String(data: d, encoding: .utf8) ?? ""
        }
        set {
            SecItemDelete(query as CFDictionary)
            guard !newValue.isEmpty, let d = newValue.data(using: .utf8) else { return }
            var q = query
            q[kSecValueData as String] = d
            q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            SecItemAdd(q as CFDictionary, nil)
        }
    }
}
