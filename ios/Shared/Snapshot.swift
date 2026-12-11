import Foundation

/// 위젯 숫자: 웹 화면이 홈을 그릴 때 넘겨준 이번 달 요약. 앱과 위젯이 App Group 으로 같이 봐요.
struct Snapshot: Codable {
    var start: String
    var end: String
    var salary: Bool
    var remain: Int
    var usable: Int
    var variable: Int
    var goal: Int
    var at: Double?
    /// 확인할 내역 수
    var review: Int?
    /// 무지출 계산 시작일(이번 달 시작 또는 첫 기록일)과 지출이 있는 날들
    var from: String?
    var spent: [String]?

    static let group = "group.app.gagyebu"
    private static let key = "widget"
    private static var store: UserDefaults { UserDefaults(suiteName: group) ?? .standard }

    static func load() -> Snapshot? {
        guard let d = store.data(forKey: key) else { return nil }
        return try? JSONDecoder().decode(Snapshot.self, from: d)
    }

    /// 웹이 보낸 JSON 그대로 저장
    @discardableResult
    static func save(json: String) -> Bool {
        guard let d = json.data(using: .utf8), (try? JSONDecoder().decode(Snapshot.self, from: d)) != nil else { return false }
        store.set(d, forKey: key)
        return true
    }

    /// 단축어로 지출이 기록되면 바로 빼기 (다음에 앱을 열면 정확한 값으로 바뀜)
    static func spend(_ tx: [String: Any]) {
        guard var s = load(), tx["type"] as? String == "지출", (tx["is_fixed"] as? Bool) != true,
              let date = tx["date"] as? String, date >= s.start, date <= s.end else { return }
        let amount = (tx["amount"] as? NSNumber)?.intValue ?? 0
        guard amount > 0 else { return }
        s.remain -= amount
        s.variable += amount
        if !(s.spent ?? []).contains(date) { s.spent = (s.spent ?? []) + [date] }
        // 어디서 쓴 건지 모르는 결제면 확인할 내역 +1 (다음에 앱을 열면 정확한 값으로 바뀜)
        let cat = tx["category"] as? String ?? "", sub = tx["subcategory"] as? String ?? ""
        if cat.isEmpty || cat == "기타" || sub == "결제수단 확인" || sub == "날짜 확인" { s.review = (s.review ?? 0) + 1 }
        if let d = try? JSONEncoder().encode(s) { store.set(d, forKey: key) }
    }

    static var ymd: DateFormatter {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }

    /// 다음 월급날 (이번 달 마지막 날 다음 날)
    var payday: Date? {
        guard let e = Snapshot.ymd.date(from: end) else { return nil }
        return Calendar.current.date(byAdding: .day, value: 1, to: e)
    }

    /// 시작일부터 어제까지(끝나는 날을 넘지 않게) 지출이 없던 날 수
    func noSpendDays(on day: Date = Date()) -> Int {
        let f = Snapshot.ymd, cal = Calendar.current, today = f.string(from: day)
        guard var d = f.date(from: from ?? start) else { return 0 }
        let spentSet = Set(spent ?? [])
        var n = 0
        while true {
            let k = f.string(from: d)
            if k >= today || k > end { break }
            if !spentSet.contains(k) { n += 1 }
            guard let next = cal.date(byAdding: .day, value: 1, to: d) else { break }
            d = next
        }
        return n
    }

    func spentToday(on day: Date = Date()) -> Bool { (spent ?? []).contains(Snapshot.ymd.string(from: day)) }

    /// 오늘부터 끝나는 날까지 남은 날 (오늘 포함). 지났으면 0
    func daysLeft(on day: Date = Date()) -> Int {
        guard let e = Snapshot.ymd.date(from: end) else { return 0 }
        let cal = Calendar.current
        let n = cal.dateComponents([.day], from: cal.startOfDay(for: day), to: cal.startOfDay(for: e)).day ?? -1
        return max(0, n + 1)
    }

    static func won(_ v: Int) -> String {
        let f = NumberFormatter()
        f.numberStyle = .decimal
        f.locale = Locale(identifier: "ko_KR")
        return (f.string(from: NSNumber(value: v)) ?? "\(v)") + "원"
    }
}
