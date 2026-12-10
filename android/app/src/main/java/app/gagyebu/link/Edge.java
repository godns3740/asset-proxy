package app.gagyebu.link;

import android.app.Activity;
import android.os.Build;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;

/**
 * Android 15(API 35)+에서 targetSdk 35 이상이면 화면이 상태바·내비게이션 바 밑까지 그려짐(edge-to-edge 강제).
 * 바·노치·키보드 높이만큼 안쪽 여백을 줘서 내용이 가려지지 않게 함. 그 이전 기기는 시스템이 알아서 처리.
 */
final class Edge {
    private Edge() {}

    static void fit(Activity a, View v) {
        if (Build.VERSION.SDK_INT < 35) return;
        WindowInsetsController c = a.getWindow().getInsetsController();
        if (c != null) c.setSystemBarsAppearance(0, WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
        v.setOnApplyWindowInsetsListener((view, in) -> {
            android.graphics.Insets i = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            view.setPadding(i.left, i.top, i.right, i.bottom);
            return WindowInsets.CONSUMED;
        });
        v.requestApplyInsets();
    }
}
