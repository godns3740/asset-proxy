package app.gagyebu.link;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.provider.Settings;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** 연결 앱 화면: ① 가계부와 연결 ② 알림 접근 허용 ③ 시험 보내기 ④ 최근 보낸 알림 */
public class MainActivity extends Activity {
    private static final int BG = 0xFF101014, CARD = 0xFF1C1C22, FIELD = 0xFF2B2B33, TEXT = 0xFFF2F4F6, SUB = 0xFF8B95A1, BLUE = 0xFF3182F6, GREEN = 0xFF2FCA73, RED = 0xFFF04452;
    private LinearLayout root;
    private String testResult = "";

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        ScrollView sv = new ScrollView(this);
        sv.setBackgroundColor(BG);
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(20), dp(28), dp(20), dp(40));
        sv.addView(root);
        setContentView(sv);
        handleLink(getIntent());
    }

    @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); setIntent(i); handleLink(i); }
    @Override protected void onResume() { super.onResume(); render(); }

    /** 가계부 웹앱에서 넘어온 링크: gagyebu://link?k=키 */
    private void handleLink(Intent i) {
        Uri u = i == null ? null : i.getData();
        if (u == null || !"gagyebu".equals(u.getScheme())) return;
        String k = u.getQueryParameter("k");
        if (k != null && k.trim().length() > 10) {
            Store.setToken(this, k);
            Toast.makeText(this, "가계부와 연결했어요", Toast.LENGTH_SHORT).show();
        }
        render();
    }

    private boolean listenerOn() {
        String flat = Settings.Secure.getString(getContentResolver(), "enabled_notification_listeners");
        return flat != null && flat.contains(getPackageName());
    }

    private void render() {
        if (root == null) return;
        root.removeAllViews();
        boolean linked = !Store.token(this).isEmpty(), on = listenerOn();

        root.addView(text("가계부 연결", 26, TEXT, true));
        TextView sub = text(linked && on ? "준비 끝! 은행·카드 알림이 오면 알아서 가계부에 기록돼요." : "은행·카드 앱 알림이 오면 가계부에 자동으로 기록해 주는 앱이에요.", 15, SUB, false);
        sub.setPadding(0, dp(8), 0, dp(20));
        root.addView(sub);

        // ① 연결
        LinearLayout c1 = card();
        c1.addView(stepTitle("① 가계부와 연결", linked));
        if (linked) {
            c1.addView(text("연결되어 있어요. 다시 연결하려면 가계부 앱에서 '연결 앱 열기'를 눌러 주세요.", 14, SUB, false));
        } else {
            c1.addView(text("가계부 앱(웹) → 시작하기 → 자동 기록 켜기 → '연결 앱 열기'를 누르면 자동으로 연결돼요. 안 되면 아래에 키를 붙여 넣어 주세요.", 14, SUB, false));
            EditText in = new EditText(this);
            in.setHint("연결 키 붙여넣기");
            in.setHintTextColor(SUB);
            in.setTextColor(TEXT);
            in.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD);
            in.setBackground(round(FIELD, 14));
            in.setPadding(dp(14), dp(12), dp(14), dp(12));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
            lp.topMargin = dp(12);
            c1.addView(in, lp);
            c1.addView(button("연결하기", true, v -> {
                String k = in.getText().toString().trim();
                if (k.length() < 10) { toast("키를 붙여 넣어 주세요"); return; }
                Store.setToken(this, k); toast("연결했어요"); render();
            }));
        }
        root.addView(c1);

        // ② 알림 접근
        LinearLayout c2 = card();
        c2.addView(stepTitle("② 알림 읽기 허용", on));
        c2.addView(text(on ? "허용되어 있어요. 돈이 오간 알림(금액 + 입금·출금·결제 같은 단어)만 가계부로 보내고, 대화 메시지는 보내지 않아요."
                : "아래 버튼 → 목록에서 '가계부 연결'을 켜 주세요. 은행·카드 알림을 읽으려면 꼭 필요해요.", 14, SUB, false));
        if (!on) c2.addView(button("알림 접근 설정 열기", true, v -> startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))));
        root.addView(c2);

        // ③ 시험
        LinearLayout c3 = card();
        c3.addView(stepTitle("③ 시험해 보기", false));
        c3.addView(text("가짜 결제 알림을 서버에 보내 읽어 보기만 해요. 가계부에는 저장되지 않아요.", 14, SUB, false));
        if (!testResult.isEmpty()) { TextView r = text(testResult, 14, TEXT, false); r.setPadding(0, dp(10), 0, 0); c3.addView(r); }
        c3.addView(button("시험 보내기", false, v -> {
            if (!linked) { toast("먼저 가계부와 연결해 주세요"); return; }
            testResult = "보내는 중…"; render();
            Sender.send(this, "시험", "[Web발신]\n[카카오뱅크]\n홍*동(1234)\n" + new SimpleDateFormat("MM/dd HH:mm", Locale.KOREA).format(new Date()) + "\n체크카드결제 4,500원\n스타벅스\n잔액 100,000원", true,
                    (ok, msg) -> runOnUiThread(() -> { testResult = (ok ? "✅ " : "⚠️ ") + msg; render(); }));
        }));
        root.addView(c3);

        // ④ 최근
        LinearLayout c4 = card();
        c4.addView(stepTitle("최근 보낸 알림", false));
        JSONArray h = Store.history(this);
        if (h.length() == 0) c4.addView(text("아직 없어요. 은행·카드 알림이 오면 여기에 보여요.", 14, SUB, false));
        SimpleDateFormat f = new SimpleDateFormat("M/d HH:mm", Locale.KOREA);
        for (int i = 0; i < h.length(); i++) {
            JSONObject o = h.optJSONObject(i);
            if (o == null) continue;
            TextView t1 = text((o.optBoolean("ok") ? "✓ " : "✗ ") + o.optString("result"), 14, o.optBoolean("ok") ? TEXT : RED, false);
            t1.setPadding(0, dp(12), 0, 0);
            c4.addView(t1);
            c4.addView(text(f.format(new Date(o.optLong("t"))) + " · " + o.optString("app") + " · " + o.optString("text").replace('\n', ' '), 12, SUB, false));
        }
        root.addView(c4);
    }

    // ── 화면 조각
    private LinearLayout card() {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setBackground(round(CARD, 22));
        l.setPadding(dp(20), dp(18), dp(20), dp(20));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
        lp.bottomMargin = dp(12);
        l.setLayoutParams(lp);
        return l;
    }
    private View stepTitle(String s, boolean done) {
        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(0, 0, 0, dp(8));
        TextView t = text(s, 17, TEXT, true);
        row.addView(t, new LinearLayout.LayoutParams(0, -2, 1));
        if (done) row.addView(text("완료", 13, GREEN, true));
        return row;
    }
    private TextView text(String s, int sp, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        t.setLineSpacing(0, 1.25f);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }
    private Button button(String s, boolean primary, View.OnClickListener l) {
        Button b = new Button(this);
        b.setText(s);
        b.setAllCaps(false);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        b.setTextColor(primary ? Color.WHITE : TEXT);
        b.setBackground(round(primary ? BLUE : FIELD, 16));
        b.setOnClickListener(l);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, dp(52));
        lp.topMargin = dp(14);
        b.setLayoutParams(lp);
        return b;
    }
    private GradientDrawable round(int color, int r) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(dp(r));
        return g;
    }
    private int dp(int v) { return (int) (v * getResources().getDisplayMetrics().density + 0.5f); }
    private void toast(String s) { Toast.makeText(this, s, Toast.LENGTH_SHORT).show(); }
}
