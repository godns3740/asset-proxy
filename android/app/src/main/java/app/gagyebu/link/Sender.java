package app.gagyebu.link;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** 가계부 서버(/api/sms)로 알림 내용을 보냄. 아이폰 단축어와 같은 주소·같은 형식 */
final class Sender {
    static final String BASE = "https://asset-proxy-uhid.vercel.app";
    private static final ExecutorService POOL = Executors.newSingleThreadExecutor();
    private Sender() {}

    interface Done { void done(boolean ok, String message); }

    /** 알림 하나 보내기. 인터넷이 없으면 나중에 다시 보내려고 저장 */
    static void send(Context ctx, String app, String text, boolean dryRun, Done done) { send(ctx, app, text, 0, dryRun, done); }
    /** at: 알림이 뜬 시각(ms). 알림 글에 시각이 없을 때 서버가 이 시각으로 기록해요 */
    static void send(Context ctx, String app, String text, long at, boolean dryRun, Done done) {
        final Context c = ctx.getApplicationContext();
        POOL.execute(() -> {
            if (!dryRun) flushPending(c);
            Result r = post(c, app, text, at, dryRun);
            if (r.network && !dryRun) Store.addPending(c, app, text, at);
            if (!dryRun) Store.addHistory(c, app, text, r.message, r.ok);
            if (done != null) done.done(r.ok, r.message);
        });
    }

    private static void flushPending(Context c) {
        JSONArray a = Store.takePending(c);
        for (int i = 0; i < a.length(); i++) {
            JSONObject o = a.optJSONObject(i);
            if (o == null) continue;
            Result r = post(c, o.optString("app"), o.optString("text"), o.optLong("at"), false);
            if (r.network) { Store.addPending(c, o.optString("app"), o.optString("text"), o.optLong("at")); continue; }
            Store.addHistory(c, o.optString("app"), o.optString("text"), r.message + " (다시 보냄)", r.ok);
        }
    }

    private static final class Result {
        final boolean ok, network; final String message;
        Result(boolean ok, boolean network, String message) { this.ok = ok; this.network = network; this.message = message; }
    }

    private static Result post(Context c, String app, String text, long at, boolean dryRun) {
        String token = Store.token(c);
        if (token.isEmpty()) return new Result(false, false, "머니머니와 연결되지 않았어요");
        HttpURLConnection h = null;
        try {
            JSONObject body = new JSONObject();
            body.put("text", text);
            body.put("source", "android");
            body.put("app", app);
            if (at > 0) body.put("at", at);
            h = (HttpURLConnection) new URL(BASE + "/api/sms" + (dryRun ? "?dryRun=1" : "")).openConnection();
            h.setRequestMethod("POST");
            h.setConnectTimeout(15000);
            h.setReadTimeout(30000);
            h.setDoOutput(true);
            h.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            h.setRequestProperty("x-app-token", token);
            try (OutputStream os = h.getOutputStream()) { os.write(body.toString().getBytes(StandardCharsets.UTF_8)); }
            int code = h.getResponseCode();
            InputStream is = code >= 400 ? h.getErrorStream() : h.getInputStream();
            String res = is == null ? "" : read(is);
            String msg;
            try { msg = new JSONObject(res).optString("message", "HTTP " + code); } catch (Exception e) { msg = "HTTP " + code; }
            if (code == 401) msg = "키가 맞지 않아요. 머니머니 앱에서 다시 연결해 주세요";
            if (code == 201 && !dryRun) {
                try { Store.widgetSpend(c, new JSONObject(res).optJSONObject("transaction")); Widget.update(c); } catch (Exception ignored) { }
            }
            return new Result(code < 300, false, msg);
        } catch (IOException e) {
            return new Result(false, true, "인터넷 연결이 없어서 나중에 다시 보낼게요");
        } catch (Exception e) {
            return new Result(false, false, "보내지 못했어요: " + e.getMessage());
        } finally {
            if (h != null) h.disconnect();
        }
    }

    private static String read(InputStream is) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int n;
        while ((n = is.read(buf)) > 0) b.write(buf, 0, n);
        return b.toString("UTF-8");
    }
}
