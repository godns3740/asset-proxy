package app.gagyebu.link;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

import org.json.JSONObject;

import java.text.NumberFormat;
import java.util.Calendar;
import java.util.Locale;

/**
 * 홈 화면 위젯: 이번 달 쓸 수 있는 돈 · 남은 날 · 하루에 쓸 돈.
 * 숫자는 앱(웹 화면)이 홈을 그릴 때 넘겨준 값(Store.widget)이고,
 * 그 뒤 알림으로 기록된 지출은 Store.widgetSpend 가 빼 줘요. 남은 날은 위젯이 날짜로 다시 계산해요.
 */
public class Widget extends AppWidgetProvider {

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) { for (int id : ids) m.updateAppWidget(id, views(c)); }

    /** 위젯을 모두 다시 그림 (값이 바뀌었을 때) */
    static void update(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        int[] ids = m.getAppWidgetIds(new ComponentName(c, Widget.class));
        if (ids.length > 0) m.updateAppWidget(ids, views(c));
    }

    private static String won(long v) { return NumberFormat.getNumberInstance(Locale.KOREA).format(v) + "원"; }

    /** 오늘부터 end(YYYY-MM-DD)까지 남은 날 (오늘 포함). end 가 지났으면 0 */
    static int daysLeft(String end) {
        try {
            String[] p = end.split("-");
            Calendar e = Calendar.getInstance(); e.clear();
            e.set(Integer.parseInt(p[0]), Integer.parseInt(p[1]) - 1, Integer.parseInt(p[2]));
            Calendar t = Calendar.getInstance();
            Calendar d = Calendar.getInstance(); d.clear();
            d.set(t.get(Calendar.YEAR), t.get(Calendar.MONTH), t.get(Calendar.DAY_OF_MONTH));
            long diff = Math.round((e.getTimeInMillis() - d.getTimeInMillis()) / 86400000.0);
            return (int) Math.max(0, diff + 1);
        } catch (Exception ex) { return 0; }
    }

    static RemoteViews views(Context c) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget);
        Intent open = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        v.setOnClickPendingIntent(R.id.w_root, PendingIntent.getActivity(c, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        JSONObject s = Store.widget(c);
        int left = s == null ? 0 : daysLeft(s.optString("end"));
        if (s == null || left == 0) {
            v.setTextViewText(R.id.w_amount, "—");
            v.setTextColor(R.id.w_amount, 0xFFFFFFFF);
            v.setTextViewText(R.id.w_sub, s == null ? "앱을 열면 보여요" : "새 달이에요 · 앱을 열어 주세요");
            v.setTextColor(R.id.w_sub, 0xFF9A9AA6);
            return v;
        }
        if (!s.optBoolean("salary", true)) {
            v.setTextViewText(R.id.w_amount, "—");
            v.setTextColor(R.id.w_amount, 0xFFFFFFFF);
            v.setTextViewText(R.id.w_sub, "월급이 들어오면 계산돼요");
            v.setTextColor(R.id.w_sub, 0xFF9A9AA6);
            return v;
        }
        long remain = s.optLong("remain");
        v.setTextViewText(R.id.w_amount, won(remain));
        v.setTextColor(R.id.w_amount, remain < 0 ? 0xFFFF6B6B : 0xFFFFFFFF);
        v.setTextViewText(R.id.w_sub, remain >= 0 ? "남은 " + left + "일 · 하루 " + won(remain / left) : won(-remain) + " 초과했어요");
        v.setTextColor(R.id.w_sub, remain >= 0 ? 0xFF7DB4FF : 0xFFFF6B6B);
        return v;
    }
}
