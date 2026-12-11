package app.gagyebu.link;

import android.app.Activity;
import android.webkit.WebView;

import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingClientStateListener;
import com.android.billingclient.api.BillingFlowParams;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.PendingPurchasesParams;
import com.android.billingclient.api.ProductDetails;
import com.android.billingclient.api.Purchase;
import com.android.billingclient.api.PurchasesUpdatedListener;
import com.android.billingclient.api.QueryProductDetailsParams;
import com.android.billingclient.api.QueryPurchasesParams;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 구글 Play 결제 (소모품). 확인·지급·소진은 서버가 해요:
 *   웹 화면 payLoad → window.onPayProducts([{id, price, currency, display}])
 *   웹 화면 payBuy(id, 계정 해시) → window.onPayResult({platform:'google', product, token}) → 서버 확인·소진
 * 서버 확인 전에 앱이 꺼져도, 다음에 payLoad 할 때 아직 소진 안 된 구매를 다시 보내요.
 */
final class Pay implements PurchasesUpdatedListener {
    static final String[] IDS = { "hide5", "ai_m", "ai_l" };
    private final Activity act;
    private final WebView web;
    private final BillingClient bc;
    private final Map<String, ProductDetails> details = new HashMap<>();

    Pay(Activity act, WebView web) {
        this.act = act;
        this.web = web;
        bc = BillingClient.newBuilder(act).setListener(this)
            .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build()).build();
    }

    private void js(String fn, Object v) {
        String arg = v == null ? "null" : v.toString();
        web.post(() -> web.evaluateJavascript("window." + fn + " && window." + fn + "(" + arg + ")", null));
    }
    private static JSONObject o(String k, Object v) { JSONObject j = new JSONObject(); try { j.put(k, v); } catch (Exception ignored) { } return j; }

    private void connect(Runnable then) {
        if (bc.isReady()) { then.run(); return; }
        bc.startConnection(new BillingClientStateListener() {
            @Override public void onBillingSetupFinished(BillingResult r) {
                if (r.getResponseCode() == BillingClient.BillingResponseCode.OK) then.run();
                else js("onPayProducts", new JSONArray());
            }
            @Override public void onBillingServiceDisconnected() { }
        });
    }

    void load() {
        connect(() -> {
            List<QueryProductDetailsParams.Product> list = new ArrayList<>();
            for (String id : IDS) list.add(QueryProductDetailsParams.Product.newBuilder().setProductId(id).setProductType(BillingClient.ProductType.INAPP).build());
            bc.queryProductDetailsAsync(QueryProductDetailsParams.newBuilder().setProductList(list).build(), (r, pds) -> {
                JSONArray out = new JSONArray();
                if (r.getResponseCode() == BillingClient.BillingResponseCode.OK && pds != null) {
                    for (ProductDetails pd : pds) {
                        ProductDetails.OneTimePurchaseOfferDetails d = pd.getOneTimePurchaseOfferDetails();
                        if (d == null) continue;
                        details.put(pd.getProductId(), pd);
                        try {
                            JSONObject j = new JSONObject();
                            j.put("id", pd.getProductId());
                            j.put("price", d.getPriceAmountMicros() / 1_000_000.0);
                            j.put("currency", d.getPriceCurrencyCode());
                            j.put("display", d.getFormattedPrice());
                            out.put(j);
                        } catch (Exception ignored) { }
                    }
                }
                js("onPayProducts", out);
                // 아직 서버에 반영 안 된(소진 안 된) 구매 다시 보내기
                bc.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.INAPP).build(), (r2, ps) -> {
                    if (r2.getResponseCode() == BillingClient.BillingResponseCode.OK && ps != null) for (Purchase p : ps) deliver(p);
                });
            });
        });
    }

    void buy(String id, String account) {
        connect(() -> act.runOnUiThread(() -> {
            ProductDetails pd = details.get(id);
            if (pd == null) { js("onPayResult", o("error", "상품을 불러오지 못했어요")); return; }
            BillingFlowParams.Builder b = BillingFlowParams.newBuilder().setProductDetailsParamsList(Collections.singletonList(
                BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(pd).build()));
            if (account != null && !account.isEmpty()) b.setObfuscatedAccountId(account);
            BillingResult r = bc.launchBillingFlow(act, b.build());
            if (r.getResponseCode() != BillingClient.BillingResponseCode.OK) js("onPayResult", o("error", "결제를 시작하지 못했어요"));
        }));
    }

    @Override
    public void onPurchasesUpdated(BillingResult r, List<Purchase> ps) {
        int c = r.getResponseCode();
        if (c == BillingClient.BillingResponseCode.OK && ps != null) { for (Purchase p : ps) deliver(p); return; }
        if (c == BillingClient.BillingResponseCode.USER_CANCELED) { js("onPayResult", o("cancelled", true)); return; }
        if (c == BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED) { load(); return; }   // 소진 안 된 구매가 있으면 다시 보냄
        js("onPayResult", o("error", "결제를 마치지 못했어요"));
    }

    private void deliver(Purchase p) {
        if (p.getPurchaseState() == Purchase.PurchaseState.PENDING) { js("onPayResult", o("pending", true)); return; }
        if (p.getPurchaseState() != Purchase.PurchaseState.PURCHASED) return;
        for (String id : p.getProducts()) {
            try {
                JSONObject j = new JSONObject();
                j.put("platform", "google");
                j.put("product", id);
                j.put("token", p.getPurchaseToken());
                js("onPayResult", j);
            } catch (Exception ignored) { }
        }
    }
}
