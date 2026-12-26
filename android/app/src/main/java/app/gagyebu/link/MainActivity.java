package app.gagyebu.link;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

/**
 * '가계부' 앱 화면: 가계부(웹)를 그대로 보여 주고, 알림 읽기(자동 기록)는 같은 앱 안에서 처리.
 * 웹 화면은 window.GagyebuApp 으로 앱 기능을 씀: 연결 키 저장, 알림 접근 설정 열기, 상태 확인.
 */
public class MainActivity extends Activity {
    private Pay payObj;
    private Pay pay() { if (payObj == null) payObj = new Pay(this, web); return payObj; }

    private static final int FILE_REQ = 1;
    private static final String HOST = Uri.parse(Sender.BASE).getHost();
    private WebView web;
    private ValueCallback<Uri[]> fileCb;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        if (android.os.Build.VERSION.SDK_INT < 35) {
            getWindow().setStatusBarColor(0xFF101014);
            getWindow().setNavigationBarColor(0xFF101014);
        }
        web = new WebView(this);
        // 안드로이드 13+ (특히 16, targetSdk 36): 뒤로 가기가 onBackPressed 로 오지 않아 앱이 바로 닫히던 것
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::handleBack);
        }
        web.setBackgroundColor(0xFF101014);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setUserAgentString(s.getUserAgentString() + " GagyebuApp/" + BuildConfigLite.VERSION);
        web.addJavascriptInterface(new Bridge(), "GagyebuApp");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (HOST.equals(u.getHost())) return false;          // 가계부 화면은 앱 안에서
                openOutside(u);                                       // 다른 사이트·PDF 등은 브라우저로
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            // 캡처 올리기: 사진 고르기 화면 열기
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileCb != null) fileCb.onReceiveValue(null);
                fileCb = cb;
                Intent i = p.createIntent();
                if (p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try { startActivityForResult(i, FILE_REQ); } catch (ActivityNotFoundException e) { fileCb = null; return false; }
                return true;
            }
        });
        web.setDownloadListener((url, ua, cd, mime, len) -> openOutside(Uri.parse(url)));
        android.widget.FrameLayout box = new android.widget.FrameLayout(this);
        box.setBackgroundColor(0xFF101014);
        box.addView(web, new android.widget.FrameLayout.LayoutParams(-1, -1));
        setContentView(box);
        Edge.fit(this, box);
        open(getIntent(), true);
    }

    @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); setIntent(i); open(i, false); }

    /** 링크로 열렸을 때: gagyebu://open?t=로그인키 (브라우저에서 넘어옴), gagyebu://link?k=문자키, gagyebu://open?tab=review (위젯) */
    private void open(Intent i, boolean first) {
        Uri u = i == null ? null : i.getData();
        String url = Sender.BASE + "/";
        if (u != null && "gagyebu".equals(u.getScheme())) {
            String k = u.getQueryParameter("k");
            if (k != null && k.trim().length() > 10) Store.setToken(this, k);
            String t = u.getQueryParameter("t");
            String tab = u.getQueryParameter("tab");   // 위젯: gagyebu://open?tab=review
            if (t != null && !t.isEmpty()) url = Sender.BASE + "/#login=" + Uri.encode(t);
            else if (tab != null && tab.matches("[a-z]+")) {
                if (!first && web.getUrl() != null) { web.evaluateJavascript("window.openTab && window.openTab('" + tab + "')", null); return; }
                url = Sender.BASE + "/#tab=" + tab;
            }
        } else if (!first) return;
        web.loadUrl(url);
    }

    @Override
    protected void onResume() {
        super.onResume();
        // 알림 접근 설정에서 돌아오면 웹 화면이 상태를 다시 그림
        if (web != null) web.evaluateJavascript("window.onAppResume && window.onAppResume()", null);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() { handleBack(); }

    // 웹 화면이 먼저 처리 (열린 창 닫기, 이전 단계, 홈으로) — 처리할 게 없으면 앱 닫기
    private void handleBack() {
        if (web == null) { finish(); return; }
        web.evaluateJavascript("window.appBack ? String(window.appBack()) : 'false'", v -> {
            if (v != null && v.contains("true")) return;
            if (web.canGoBack()) web.goBack(); else finish();
        });
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req != FILE_REQ || fileCb == null) return;
        Uri[] out = null;
        if (res == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                out = new Uri[data.getClipData().getItemCount()];
                for (int k = 0; k < out.length; k++) out[k] = data.getClipData().getItemAt(k).getUri();
            } else if (data.getData() != null) out = new Uri[]{ data.getData() };
        }
        fileCb.onReceiveValue(out);
        fileCb = null;
    }

    private void openOutside(Uri u) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) { }
    }

    /** 웹 화면에서 window.GagyebuApp.xxx() 로 부르는 앱 기능 */
    private final class Bridge {
        @JavascriptInterface public boolean isApp() { return true; }

        @JavascriptInterface public String status() {
            try {
                JSONObject o = new JSONObject();
                o.put("linked", !Store.token(MainActivity.this).isEmpty());
                o.put("listener", StatusActivity.listenerOn(MainActivity.this));
                o.put("version", BuildConfigLite.VERSION);
                return o.toString();
            } catch (Exception e) { return "{}"; }
        }

        @JavascriptInterface public void payLoad() { runOnUiThread(() -> pay().load()); }
        @JavascriptInterface public void payBuy(String id, String account) { runOnUiThread(() -> pay().buy(id, account)); }

        @JavascriptInterface public void setWidget(String json) { Store.setWidget(MainActivity.this, json); Widget.update(MainActivity.this); }

        @JavascriptInterface public void setKey(String key) { if (key != null && key.length() > 10) Store.setToken(MainActivity.this, key); }

        @JavascriptInterface public void openListenerSettings() {
            runOnUiThread(() -> {
                try { startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)); }
                catch (Exception e) { startActivity(new Intent(Settings.ACTION_SETTINGS)); }
            });
        }

        @JavascriptInterface public void openStatus() {
            runOnUiThread(() -> startActivity(new Intent(MainActivity.this, StatusActivity.class)));
        }
    }
}
