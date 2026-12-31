package app.gagyebu.link;

import android.app.Notification;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

/**
 * 휴대폰에 뜨는 알림 중 '돈이 오간 알림'만 골라서 가계부로 보냄 (규칙은 Filter).
 * 은행·카드 앱 푸시, 은행 문자, 카카오톡 알림톡(카드사·은행 채널) 등.
 */
public class BankNotificationListener extends NotificationListenerService {

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        try {
            if (Store.token(this).isEmpty()) return;
            Notification n = sbn.getNotification();
            if (n == null || (n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return;
            Bundle ex = n.extras;
            if (ex == null) return;
            String body = str(ex.getCharSequence(Notification.EXTRA_BIG_TEXT));
            if (body.isEmpty()) body = str(ex.getCharSequence(Notification.EXTRA_TEXT));
            String pkg = sbn.getPackageName();
            String text = Filter.textToSend(pkg, getPackageName(), str(ex.getCharSequence(Notification.EXTRA_TITLE)), body);
            if (text == null) return;
            // 알림이 처음 뜬 시각: 새 알림이 오면 예전 알림이 다시 올라오는데(같은 key·같은 when), 그건 다시 보내지 않아요
            long when = n.when > 0 ? n.when : sbn.getPostTime();
            String again = pkg + "|" + sbn.getKey() + "|" + when;
            if (Store.seen(this, pkg + "|" + text)) { Store.seen(this, again); return; }
            if (Store.seen(this, again)) return;
            Sender.send(this, appLabel(pkg), text, when, false, null);
        } catch (Exception ignored) { }
    }

    private String appLabel(String pkg) {
        try { return getPackageManager().getApplicationLabel(getPackageManager().getApplicationInfo(pkg, 0)).toString(); }
        catch (Exception e) { return pkg; }
    }

    private static String str(CharSequence s) { return s == null ? "" : s.toString().trim(); }
}
