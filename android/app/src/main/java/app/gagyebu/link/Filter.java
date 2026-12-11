package app.gagyebu.link;

import java.util.regex.Pattern;

/**
 * 어떤 알림을 가계부로 보낼지 정하는 규칙 (안드로이드에 의존하지 않아 따로 시험할 수 있음).
 * 돈이 오간 알림(금액 + 입금·출금·결제 같은 단어)만 보내고,
 * 메신저·문자 앱은 보낸 사람이 은행·카드사일 때만 보냄. 개인 대화는 보내지 않음.
 */
final class Filter {
    private Filter() {}

    // 금액: 12,000원 / 5000원 / 1,234,567 원 / 신한 문자처럼 '원' 없이 "출금 20,000"
    static final Pattern AMOUNT = Pattern.compile("[0-9]{1,3}(,[0-9]{3})+\\s*원|[0-9]{3,}\\s*원|(입금|출금|승인|결제|이체|사용)\\s*[0-9]{1,3}(,[0-9]{3})+");
    // 돈이 오갔다는 단어 (토스·카카오페이: "보냈어요", "받았어요", "도착했어요")
    static final Pattern MONEY_WORD = Pattern.compile("입금|출금|승인|결제|이체|취소|잔액|사용|일시불|할부|송금|충전|환불|지급|보냈|받았|도착");
    // 금융 회사 표시 (메신저·문자 앱에서는 이게 있어야 보냄)
    static final Pattern FIN_SENDER = Pattern.compile("은행|뱅크|카드|금고|증권|농협|수협|신협|저축|우체국|Web발신|KB|NH|IBK|SC제일|페이|토스");
    // 항목 이름이 붙은 카드사 알림 (하나카드 RCS 문자처럼 보낸 사람이 번호로만 보일 때): "사용처 ... 거래시간 ..." / "거래종류 신용"
    static final Pattern CARD_FORM = Pattern.compile("(사용처|가맹점)[\\s\\S]{0,80}(거래시간|거래일시|누적금액)|거래종류\\s*(신용|체크)");
    // 메신저·문자 앱 (개인 대화가 섞임)
    static final Pattern CHAT_APPS = Pattern.compile(
            "com\\.kakao\\.talk|com\\.samsung\\.android\\.messaging|com\\.google\\.android\\.apps\\.messaging|com\\.android\\.mms|"
            + "com\\.android\\.messaging|com\\.skt\\.prod\\.dialer|com\\.lguplus\\..*|com\\.kt\\..*|com\\.nhn\\.android\\.band");
    // 아예 보지 않는 앱 (대화만 오가는 앱)
    static final Pattern SKIP_APPS = Pattern.compile(
            "org\\.telegram\\..*|jp\\.naver\\.line\\.android|com\\.facebook\\.orca|com\\.instagram\\.android|com\\.discord|com\\.whatsapp|"
            + "com\\.google\\.android\\.gm|com\\.microsoft\\.teams|com\\.Slack");

    /** 보낼 알림이면 보낼 글자(제목 + 본문), 아니면 null */
    static String textToSend(String pkg, String own, String title, String body) {
        if (pkg == null || pkg.equals(own) || SKIP_APPS.matcher(pkg).matches()) return null;
        title = title == null ? "" : title.trim();
        body = body == null ? "" : body.trim();
        if (body.isEmpty()) return null;
        String text = title.isEmpty() ? body : title + "\n" + body;
        if (!AMOUNT.matcher(text).find() || !MONEY_WORD.matcher(text).find()) return null;
        if (CHAT_APPS.matcher(pkg).matches()) {
            // 문자: [Web발신] 이 있거나 보낸 사람(제목)·첫머리([NH농협] 등)가 금융 회사일 때만. 카카오톡: 알림톡 채널 이름(제목)이 금융 회사일 때만
            // 첫머리는 짧게 봐요: 개인 문자 "용돈 보냈어~ 결제는 카드로 해"의 '카드'에 걸리지 않게
            String head = title + " " + body.substring(0, Math.min(body.length(), 12));
            if (!FIN_SENDER.matcher(head).find() && !CARD_FORM.matcher(body).find()) return null;
        }
        return text;
    }
}
