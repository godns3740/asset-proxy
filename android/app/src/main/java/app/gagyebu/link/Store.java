package app.gagyebu.link;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

/** 휴대폰에 저장하는 것: 연결 키, 최근 보낸 알림 기록, 못 보낸 알림(다시 보내기용), 중복 확인용 지문 */
final class Store {
    private static final String NAME = "gagyebu";
    private Store() {}

    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences(NAME, Context.MODE_PRIVATE); }

    static String token(Context c) { return prefs(c).getString("token", ""); }
    static void setToken(Context c, String t) { prefs(c).edit().putString("token", t == null ? "" : t.trim()).apply(); }

    // ── 위젯 숫자 (웹 화면이 홈을 그릴 때 넘겨줌): {end, salary, remain, usable, variable, goal, at}
    static JSONObject widget(Context c) {
        try { String s = prefs(c).getString("widget", ""); return s.isEmpty() ? null : new JSONObject(s); } catch (Exception e) { return null; }
    }
    static void setWidget(Context c, String json) {
        try { new JSONObject(json); prefs(c).edit().putString("widget", json).apply(); } catch (Exception ignored) { }
    }
    /**
     * 알림으로 지출이 기록되면 위젯 숫자를 바로 고치기 (다음에 앱을 열면 정확한 값으로 바뀜)
     * - 쓸 수 있는 돈에서 빼기, 그날을 '지출 있는 날'에 넣기
     * - 어디서 쓴 건지 모르는 결제(카테고리 없음·기타, 결제수단·날짜 확인)면 확인할 내역 +1
     */
    static synchronized void widgetSpend(Context c, JSONObject tx) {
        JSONObject s = widget(c);
        if (s == null || tx == null) return;
        if (!"지출".equals(tx.optString("type")) || tx.optBoolean("is_fixed")) return;
        String d = tx.optString("date");
        if (d.compareTo(s.optString("start")) < 0 || d.compareTo(s.optString("end")) > 0) return;
        long a = tx.optLong("amount");
        if (a <= 0) return;
        try {
            s.put("remain", s.optLong("remain") - a);
            s.put("variable", s.optLong("variable") + a);
            JSONArray sp = s.optJSONArray("spent");
            if (sp == null) { sp = new JSONArray(); s.put("spent", sp); }
            boolean has = false;
            for (int i = 0; i < sp.length(); i++) if (d.equals(sp.optString(i))) { has = true; break; }
            if (!has) sp.put(d);
            String cat = tx.optString("category", ""), sub = tx.optString("subcategory", "");
            if (cat.isEmpty() || "null".equals(cat) || "기타".equals(cat) || "결제수단 확인".equals(sub) || "날짜 확인".equals(sub))
                s.put("review", s.optInt("review") + 1);
            prefs(c).edit().putString("widget", s.toString()).apply();
        } catch (Exception ignored) { }
    }

    // ── 최근 기록 (화면에 보여 줌, 최대 30개)
    static synchronized void addHistory(Context c, String app, String text, String result, boolean ok) {
        try {
            JSONArray a = new JSONArray(prefs(c).getString("history", "[]"));
            JSONObject o = new JSONObject();
            o.put("t", System.currentTimeMillis());
            o.put("app", app);
            o.put("text", text.length() > 120 ? text.substring(0, 120) + "…" : text);
            o.put("result", result);
            o.put("ok", ok);
            JSONArray n = new JSONArray();
            n.put(o);
            for (int i = 0; i < a.length() && n.length() < 30; i++) n.put(a.get(i));
            prefs(c).edit().putString("history", n.toString()).apply();
        } catch (Exception ignored) { }
    }
    static JSONArray history(Context c) {
        try { return new JSONArray(prefs(c).getString("history", "[]")); } catch (Exception e) { return new JSONArray(); }
    }

    // ── 같은 알림이 다시 올라와도 한 번만 보냄 (최근 50개 지문)
    static synchronized boolean seen(Context c, String key) {
        String h = Integer.toHexString(key.hashCode());
        String list = prefs(c).getString("seen", "");
        if (("," + list + ",").contains("," + h + ",")) return true;
        String[] parts = list.isEmpty() ? new String[0] : list.split(",");
        StringBuilder sb = new StringBuilder(h);
        for (int i = 0; i < parts.length && i < 199; i++) sb.append(',').append(parts[i]);
        prefs(c).edit().putString("seen", sb.toString()).apply();
        return false;
    }

    // ── 인터넷이 없어서 못 보낸 알림: 다음에 다시 보냄 (최대 50개)
    static synchronized void addPending(Context c, String app, String text, long at) {
        try {
            JSONArray a = new JSONArray(prefs(c).getString("pending", "[]"));
            if (a.length() >= 50) return;
            JSONObject o = new JSONObject();
            o.put("app", app);
            o.put("text", text);
            if (at > 0) o.put("at", at);
            a.put(o);
            prefs(c).edit().putString("pending", a.toString()).apply();
        } catch (Exception ignored) { }
    }
    static synchronized JSONArray takePending(Context c) {
        try {
            JSONArray a = new JSONArray(prefs(c).getString("pending", "[]"));
            prefs(c).edit().putString("pending", "[]").apply();
            return a;
        } catch (Exception e) { return new JSONArray(); }
    }
}
