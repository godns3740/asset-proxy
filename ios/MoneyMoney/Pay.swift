import StoreKit

/// 앱 내 구입 (StoreKit 2, 소모품). 확인·지급은 서버가 해요:
///   웹 화면 payLoad → onPayProducts([{id, price, currency, display}])
///   웹 화면 payBuy(id, 계정 UUID) → onPayResult({platform:'apple', jws, tid})  → 서버 확인 → payFinish(tid)
/// 서버 확인 전에 앱이 꺼져도, 다음에 payLoad 할 때 끝나지 않은 거래를 다시 보내요.
@MainActor
final class Pay {
    static let ids = ["hide5", "ai_m", "ai_l"]
    private var products: [String: Product] = [:]
    private var waiting: [String: Transaction] = [:]
    private var listening = false
    private let send: (String, Any) -> Void   // (JS 함수 이름, 값)

    init(send: @escaping (String, Any) -> Void) { self.send = send }

    func load() {
        Task {
            do {
                let list = try await Product.products(for: Self.ids)
                products = Dictionary(uniqueKeysWithValues: list.map { ($0.id, $0) })
                send("onPayProducts", list.map { p in
                    ["id": p.id, "price": NSDecimalNumber(decimal: p.price).doubleValue,
                     "currency": p.priceFormatStyle.currencyCode, "display": p.displayPrice] as [String: Any]
                })
            } catch {
                send("onPayProducts", [Any]())
            }
            for await r in Transaction.unfinished { deliver(r) }
            listen()
        }
    }

    // 다른 기기·승인 대기(아이 구매 요청 등)로 나중에 끝난 거래
    private func listen() {
        guard !listening else { return }
        listening = true
        Task { for await r in Transaction.updates { deliver(r) } }
    }

    func buy(_ id: String, account: String) {
        Task {
            guard let p = products[id] else { send("onPayResult", ["error": "상품을 불러오지 못했어요"]); return }
            var opts: Set<Product.PurchaseOption> = []
            if let u = UUID(uuidString: account) { opts.insert(.appAccountToken(u)) }
            do {
                switch try await p.purchase(options: opts) {
                case .success(let r): deliver(r)
                case .userCancelled: send("onPayResult", ["cancelled": true])
                case .pending: send("onPayResult", ["pending": true])
                @unknown default: send("onPayResult", ["error": "결제를 마치지 못했어요"])
                }
            } catch {
                send("onPayResult", ["error": "결제를 마치지 못했어요"])
            }
        }
    }

    private func deliver(_ r: VerificationResult<Transaction>) {
        let t = r.unsafePayloadValue
        guard t.productType == .consumable, t.revocationDate == nil else { return }
        waiting[String(t.id)] = t
        send("onPayResult", ["platform": "apple", "jws": r.jwsRepresentation, "tid": String(t.id)])
    }

    /// 서버가 지급을 마친 거래만 끝내요
    func finish(_ tid: String) {
        Task {
            if let t = waiting.removeValue(forKey: tid) { await t.finish(); return }
            for await r in Transaction.unfinished where String(r.unsafePayloadValue.id) == tid { await r.unsafePayloadValue.finish() }
        }
    }
}
