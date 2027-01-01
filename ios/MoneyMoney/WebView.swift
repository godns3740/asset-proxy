import SwiftUI
import WebKit
import WidgetKit

@MainActor
final class WebModel: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    let view: WKWebView
    private var loaded = false
    private let apple = AppleLogin()
    private let webLogin = WebLogin()
    private lazy var pay = Pay { [weak self] fn, v in self?.js(fn, v) }

    override init() {
        let cfg = WKWebViewConfiguration()
        cfg.allowsInlineMediaPlayback = true
        cfg.websiteDataStore = .default()
        cfg.applicationNameForUserAgent = "GagyebuApp-iOS/1.0 iOS/\(UIDevice.current.systemVersion)"  // 웹이 iOS 버전에 맞는 자동 기록 방법을 고르게
        view = WKWebView(frame: .zero, configuration: cfg)
        super.init()
        cfg.userContentController.add(self, name: "gagyebu")
        cfg.userContentController.addUserScript(WKUserScript(source: Self.bridge(), injectionTime: .atDocumentStart, forMainFrameOnly: true))
        view.navigationDelegate = self
        view.uiDelegate = self
        view.isOpaque = false
        view.backgroundColor = UIColor(red: 0x10 / 255, green: 0x10 / 255, blue: 0x14 / 255, alpha: 1)
        view.scrollView.backgroundColor = view.backgroundColor
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.allowsBackForwardNavigationGestures = false
        #if DEBUG
        if #available(iOS 16.4, *) { view.isInspectable = true }
        #endif
    }

    /// 웹 화면이 쓰는 window.GagyebuApp (안드로이드 앱과 같은 이름, platform() 만 'ios')
    private static func bridge() -> String {
        """
        (function(){
          var linked = \(KeyStore.linked ? "true" : "false");
          // 웹 저장소의 로그인 키가 사라졌으면 키체인에 보관한 값으로 되살려요
          try { var saved = \(Self.jsString(LoginStore.token)); if (saved && !localStorage.getItem('gw_app_token')) localStorage.setItem('gw_app_token', saved); } catch (e) {}
          function post(m){ try { webkit.messageHandlers.gagyebu.postMessage(m); } catch (e) {} }
          window.GagyebuApp = {
            isApp: function(){ return true; },
            platform: function(){ return 'ios'; },
            status: function(){ return JSON.stringify({ linked: linked, platform: 'ios', applePay: true }); },
            appleSignIn: function(mode){ post({ cmd: 'apple', mode: String(mode || 'login') }); },
            openAuth: function(u){ post({ cmd: 'auth', url: String(u) }); },
            closeAuth: function(){ post({ cmd: 'authClose' }); },
            payLoad: function(){ post({ cmd: 'payLoad' }); },
            payBuy: function(id, acct){ post({ cmd: 'payBuy', id: String(id), acct: String(acct || '') }); },
            payFinish: function(tid){ post({ cmd: 'payFinish', tid: String(tid) }); },
            setWidget: function(j){ post({ cmd: 'widget', json: String(j) }); },
            saveLogin: function(t){ post({ cmd: 'saveLogin', token: String(t || '') }); },
            setKey: function(k){ if (k && String(k).length > 10) { linked = true; post({ cmd: 'setKey', key: String(k) }); } },
            openListenerSettings: function(){ post({ cmd: 'shortcuts' }); },
            openStatus: function(){ post({ cmd: 'shortcuts' }); }
          };
        })();
        """
    }

    /// 자바스크립트 문자열로 안전하게 (따옴표·역슬래시 등 이스케이프)
    private static func jsString(_ s: String) -> String {
        guard let d = try? JSONSerialization.data(withJSONObject: s, options: [.fragmentsAllowed]), let j = String(data: d, encoding: .utf8) else { return "\"\"" }
        return j
    }

    func loadIfNeeded() {
        guard !loaded else { return }
        loaded = true
        view.load(URLRequest(url: Server.base))
    }

    /// gagyebu://open?t=로그인키 , gagyebu://link?k=문자키 , gagyebu://open?tab=review (위젯)
    func open(url: URL) {
        guard url.scheme == "gagyebu" else { return }
        let q = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        if let k = q.first(where: { $0.name == "k" })?.value, k.count > 10 { KeyStore.key = k }
        let hasLogin = !(q.first(where: { $0.name == "t" })?.value ?? "").isEmpty
        if !hasLogin, let tab = q.first(where: { $0.name == "tab" })?.value, tab.range(of: "^[a-z]+$", options: .regularExpression) != nil {
            // 이미 떠 있으면 탭만 바꾸고, 아니면 그 탭으로 열기
            if loaded, view.url != nil { js("openTab", tab); return }
            loaded = true
            if let u = URL(string: Server.base.absoluteString + "/#tab=" + tab) { view.load(URLRequest(url: u)) }
            return
        }
        if !hasLogin, loaded, view.url != nil { return }   // 그냥 앱 열기(위젯): 보던 화면 그대로
        var target = Server.base
        if let t = q.first(where: { $0.name == "t" })?.value, !t.isEmpty,
           let enc = t.addingPercentEncoding(withAllowedCharacters: .alphanumerics),
           let u = URL(string: Server.base.absoluteString + "/#login=" + enc) { target = u }
        loaded = true
        view.load(URLRequest(url: target))
    }

    /// 웹 화면의 window[fn](값) 부르기
    func js(_ fn: String, _ value: Any) {
        guard let d = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed]), let j = String(data: d, encoding: .utf8) else { return }
        view.evaluateJavaScript("window.\(fn) && window.\(fn)(\(j))", completionHandler: nil)
    }

    func resumed() {
        view.evaluateJavaScript("window.onAppResume && window.onAppResume()", completionHandler: nil)
    }

    // MARK: 웹 → 앱
    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let m = message.body as? [String: Any], let cmd = m["cmd"] as? String else { return }
        switch cmd {
        case "saveLogin":
            let t = m["token"] as? String ?? ""
            if t.isEmpty || t.count > 20, t.count < 200, t != LoginStore.token {
                LoginStore.token = t
                // 다음에 화면을 다시 불러올 때 예전 키를 되살리지 않게 시작 스크립트도 새로
                let ucc = view.configuration.userContentController
                ucc.removeAllUserScripts()
                ucc.addUserScript(WKUserScript(source: Self.bridge(), injectionTime: .atDocumentStart, forMainFrameOnly: true))
            }
        case "setKey":
            if let k = m["key"] as? String, k.count > 10 { KeyStore.key = k }
        case "auth":
            if let s = m["url"] as? String, let u = URL(string: s), u.scheme == "https" {
                webLogin.start(u) { [weak self] in self?.view.evaluateJavaScript("window.onAuthDone && window.onAuthDone()", completionHandler: nil) }
            }
        case "authClose":
            webLogin.close()
        case "apple":
            apple.start { [weak self] r in self?.js("onAppleNative", r) }
        case "payLoad":
            pay.load()
        case "payBuy":
            if let id = m["id"] as? String { pay.buy(id, account: m["acct"] as? String ?? "") }
        case "payFinish":
            if let t = m["tid"] as? String { pay.finish(t) }
        case "widget":
            if let j = m["json"] as? String, Snapshot.save(json: j) { WidgetCenter.shared.reloadAllTimelines() }
        case "shortcuts":
            if let u = URL(string: "shortcuts://") { UIApplication.shared.open(u) }
        default: break
        }
    }

    // MARK: 가계부 화면은 앱 안에서, 다른 사이트는 Safari 로
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        guard let u = a.request.url else { return decisionHandler(.cancel) }
        let s = u.scheme ?? ""
        if s == "about" || s == "blob" || s == "data" { return decisionHandler(.allow) }
        if (s == "https" || s == "http") && u.host == Server.host && a.targetFrame != nil { return decisionHandler(.allow) }
        if a.targetFrame == nil || u.host != Server.host || !(s == "https" || s == "http") {
            UIApplication.shared.open(u)
            return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }

    // window.open / target=_blank
    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures) -> WKWebView? {
        if let u = a.request.url { UIApplication.shared.open(u) }
        return nil
    }

    // alert / confirm (웹 화면은 자체 창을 쓰지만 혹시 몰라)
    func webView(_ w: WKWebView, runJavaScriptAlertPanelWithMessage msg: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping @MainActor () -> Void) {
        present(UIAlertController(title: nil, message: msg, preferredStyle: .alert), actions: [("확인", true)]) { _ in completionHandler() }
    }

    func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage msg: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping @MainActor (Bool) -> Void) {
        present(UIAlertController(title: nil, message: msg, preferredStyle: .alert), actions: [("취소", false), ("확인", true)], done: completionHandler)
    }

    private func present(_ ac: UIAlertController, actions: [(String, Bool)], done: @escaping (Bool) -> Void) {
        for (t, v) in actions { ac.addAction(UIAlertAction(title: t, style: v ? .default : .cancel) { _ in done(v) }) }
        let root = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow?.rootViewController }.first
        guard let top = root else { return done(false) }
        var p = top
        while let n = p.presentedViewController { p = n }
        p.present(ac, animated: true)
    }

    // 웹 프로세스가 죽으면 다시 불러오기 (흰 화면 방지)
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { w.reload() }
}

struct WebScreen: UIViewRepresentable {
    @ObservedObject var model: WebModel
    func makeUIView(context: Context) -> WKWebView { model.loadIfNeeded(); return model.view }
    func updateUIView(_ v: WKWebView, context: Context) {}
}
