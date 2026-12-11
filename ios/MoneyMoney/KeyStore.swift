import Foundation

/// 문자 기록용 키 (가계부 서버가 만들어 준 값). 앱과 단축어 동작이 같이 쓴다.
enum KeyStore {
    private static let name = "sms_key"
    static var key: String {
        get { UserDefaults.standard.string(forKey: name) ?? "" }
        set { UserDefaults.standard.set(newValue, forKey: name) }
    }
    static var linked: Bool { key.count > 10 }
}
