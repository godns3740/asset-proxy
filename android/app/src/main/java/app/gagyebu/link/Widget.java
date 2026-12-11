package app.gagyebu.link;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.NumberFormat;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * 홈 화면 위젯 4종 (같은 모양, 내용만 달라요)
 *  MONEY   쓸 수 있는 돈 · 남은 날 · 하루에 쓸 돈   (이 클래스)
 *  REVIEW  확인할 내역 N건 → 누르면 확인 탭          (WidgetReview)
 *  PAYDAY  월급까지 N일                              (WidgetPayday)
 *  NOSPEND 이번 달 무지출 N일                        (WidgetNoSpend)
 * 숫자는 앱(웹 화면)이 넘겨준 값(Store.widget)이고, 그 뒤 알림으로 기록된 지출은 Store.widgetSpend 가 고쳐 줘요.
 * 날짜로 바뀌는 값(남은 날, 무지출 날)은 위젯이 다시 계산하고, 자정마다 알람으로 다시 그려요.
 */
public class Widget extends AppWidgetProvider {
    static final int MONEY = 0, REVIEW = 1, PAYDAY = 2, NOSPEND = 3;
    private static final String TICK = "app.gagyebu.WIDGET_TICK";
    private static final Class<?>[] ALL = { Widget.class, WidgetReview.class, WidgetPayday.class, WidgetNoSpend.class };

    private static final int WHITE = 0xFFFFFFFF, GRAY = 0xFF9A9AA6, BLUE = 0xFF7DB4FF, RED = 0xFFFF6B6B, GREEN = 0xFF4ADE80;

    int kind() { return MONEY; }

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        for (int id : ids) m.updateAppWidget(id, views(c, kind()));
        scheduleMidnight(c);
    }

    @Override
    public void onReceive(Context c, Intent i) {
        if (TICK.equals(i.getAction())) { update(c); return; }
        super.onReceive(c, i);
    }

    /** 위젯을 모두 다시 그림 (값이 바뀌었을 때, 자정) */
    static void update(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        boolean any = false;
        for (int k = 0; k < ALL.length; k++) {
            int[] ids = m.getAppWidgetIds(new ComponentName(c, ALL[k]));
            if (ids.length > 0) { m.updateAppWidget(ids, views(c, k)); any = true; }
        }
        if (any) scheduleMidnight(c);
    }

    /** 다음 자정 조금 뒤에 다시 그리기 (정확하지 않아도 되는 알람이라 권한이 필요 없어요) */
    private static void scheduleMidnight(Context c) {
        try {
            Calendar t = Calendar.getInstance();
            t.add(Calendar.DAY_OF_MONTH, 1);
            t.set(Calendar.HOUR_OF_DAY, 0); t.set(Calendar.MINUTE, 1); t.set(Calendar.SECOND, 0);
            Intent i = new Intent(c, Widget.class).setAction(TICK);
            PendingIntent p = PendingIntent.getBroadcast(c, 7, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
            if (am != null) am.set(AlarmManager.RTC, t.getTimeInMillis(), p);
        } catch (Exception ignored) { }
    }

    private static String won(long v) { return NumberFormat.getNumberInstance(Locale.KOREA).format(v) + "원"; }

    /** 알림 기록 스레드에서도 부르니까 매번 새로 만들어요 (SimpleDateFormat 은 스레드에 안전하지 않음) */
    private static SimpleDateFormat ymd() { return new SimpleDateFormat("yyyy-MM-dd", Locale.US); }
    static String today() { return ymd().format(Calendar.getInstance().getTime()); }

    private static Calendar day(String ymd) {
        String[] p = ymd.split("-");
        Calendar e = Calendar.getInstance(); e.clear();
        e.set(Integer.parseInt(p[0]), Integer.parseInt(p[1]) - 1, Integer.parseInt(p[2]));
        return e;
    }

    /** 오늘부터 end(YYYY-MM-DD)까지 남은 날 (오늘 포함). end 가 지났으면 0 */
    static int daysLeft(String end) {
        try {
            long diff = Math.round((day(end).getTimeInMillis() - day(today()).getTimeInMillis()) / 86400000.0);
            return (int) Math.max(0, diff + 1);
        } catch (Exception ex) { return 0; }
    }

    /** from 부터 어제까지(end 를 넘지 않게) 지출이 없던 날 수 */
    static int noSpendDays(JSONObject s) {
        try {
            String from = s.optString("from", s.optString("start")), end = s.optString("end"), td = today();
            if (from.isEmpty()) return 0;
            Set<String> spent = new HashSet<>();
            JSONArray a = s.optJSONArray("spent");
            if (a != null) for (int i = 0; i < a.length(); i++) spent.add(a.optString(i));
            int n = 0;
            for (Calendar d = day(from); ; d.add(Calendar.DAY_OF_MONTH, 1)) {
                String k = ymd().format(d.getTime());
                if (k.compareTo(td) >= 0 || k.compareTo(end) > 0) break;
                if (!spent.contains(k)) n++;
            }
            return n;
        } catch (Exception e) { return 0; }
    }

    private static boolean spentToday(JSONObject s) {
        JSONArray a = s.optJSONArray("spent");
        String td = today();
        if (a != null) for (int i = 0; i < a.length(); i++) if (td.equals(a.optString(i))) return true;
        return false;
    }

    private static void set(RemoteViews v, String label, String amount, int amountColor, String sub, int subColor) {
        v.setTextViewText(R.id.w_label, label);
        v.setTextViewText(R.id.w_amount, amount);
        v.setTextColor(R.id.w_amount, amountColor);
        v.setTextViewText(R.id.w_sub, sub);
        v.setTextColor(R.id.w_sub, subColor);
    }

    static RemoteViews views(Context c, int kind) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget);
        // 누르면 앱 열기 (확인할 내역은 확인 탭으로)
        Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (kind == REVIEW) open.setAction(Intent.ACTION_VIEW).setData(Uri.parse("gagyebu://open?tab=review"));
        v.setOnClickPendingIntent(R.id.w_root, PendingIntent.getActivity(c, 100 + kind, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));

        String label = kind == REVIEW ? "확인할 내역" : kind == PAYDAY ? "월급까지" : kind == NOSPEND ? "이번 달 무지출" : "쓸 수 있는 돈";
        JSONObject s = Store.widget(c);
        if (s == null) { set(v, label, "—", WHITE, "앱을 열면 보여요", GRAY); return v; }
        int left = daysLeft(s.optString("end"));

        if (kind == REVIEW) {
            int n = Math.max(0, s.optInt("review"));
            set(v, label, n + "건", WHITE, n > 0 ? "눌러서 정리해요" : "모두 정리했어요 ✓", n > 0 ? BLUE : GREEN);
            return v;
        }
        if (kind == PAYDAY) {
            if (left > 0) {
                Calendar pay = day(s.optString("end"));
                pay.add(Calendar.DAY_OF_MONTH, 1);
                String date = new SimpleDateFormat("M월 d일 (E)", Locale.KOREA).format(pay.getTime());
                set(v, label, left + "일", WHITE, date, BLUE);
            } else {
                Calendar pay = day(s.optString("end"));
                pay.add(Calendar.DAY_OF_MONTH, 1);
                boolean isToday = ymd().format(pay.getTime()).equals(today());
                set(v, label, isToday ? "오늘" : "—", WHITE, isToday ? "월급날이에요 🎉" : "새 달이에요 · 앱을 열어 주세요", isToday ? GREEN : GRAY);
            }
            return v;
        }
        if (left == 0) { set(v, label, "—", WHITE, "새 달이에요 · 앱을 열어 주세요", GRAY); return v; }
        if (kind == NOSPEND) {
            boolean spent = spentToday(s);
            set(v, label, noSpendDays(s) + "일", WHITE, spent ? "오늘은 썼어요" : "오늘도 아직 0원 ✨", spent ? GRAY : GREEN);
            return v;
        }
        if (!s.optBoolean("salary", true)) { set(v, label, "—", WHITE, "월급이 들어오면 계산돼요", GRAY); return v; }
        long remain = s.optLong("remain");
        set(v, label, won(remain), remain < 0 ? RED : WHITE,
            remain >= 0 ? "남은 " + left + "일 · 하루 " + won(remain / left) : won(-remain) + " 초과했어요", remain >= 0 ? BLUE : RED);
        return v;
    }
}
