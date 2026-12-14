// 스토어 스크린샷 만들기: 예시 데이터로 앱 화면을 찍고 문구를 얹어요.
//   node docs/store/make-shots.cjs           → docs/store/play-*.png (1080×1920), appstore-*.png (1320×2868)
// 필요: playwright (chromium). 실제 서버·계정은 쓰지 않아요 (/api 는 전부 가짜 응답).
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '../..'), OUT = __dirname;
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

// ── 예시 데이터 (오늘 기준, 월급날 25일) ──
const pad = n => String(n).padStart(2, '0'), ds = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const now = new Date(), payday = new Date(now.getFullYear(), now.getMonth() - (now.getDate() >= 25 ? 0 : 1), 25);
const day = k => { const d = new Date(payday); d.setDate(d.getDate() + k); return d > now ? ds(now) : ds(d); };
const cats = [['식비', '#f59e0b'], ['카페', '#a16207'], ['쇼핑', '#ec4899'], ['교통', '#06b6d4'], ['생활', '#8b5cf6'], ['주거', '#64748b'], ['통신', '#0ea5e9'], ['구독', '#ef4444'], ['보험', '#14b8a6'], ['데이트', '#f43f5e'], ['기타', '#9ca3af']]
  .map(([name, color], i) => ({ id: i + 1, name, color, type: '지출' })).concat([{ id: 50, name: '월급', color: '#22c55e', type: '수입' }]);
let id = 1;
const T = (k, category, memo, amount, o = {}) => ({ id: id++, owner: 'a', date: day(k), type: '지출', category, payment: '체크카드', memo, amount, ...o });
const tx = [
  { id: id++, owner: 'a', date: day(0), type: '수입', category: '월급', payment: '계좌이체', memo: '머니회사 급여', amount: 3200000 },
  T(0, '주거', '월세', 550000, { is_fixed: true, payment: '계좌이체' }), T(2, '주거', '관리비', 118000, { is_fixed: true, payment: '계좌이체' }),
  T(3, '통신', 'SKT 통신비', 55000, { is_fixed: true }), T(4, '구독', '넷플릭스', 17000, { is_fixed: true }),
  T(0, '식비', '김밥천국 · 12:10', 8500), T(1, '카페', '스타벅스 · 08:40', 6300), T(1, '교통', '카카오T · 23:10', 12400),
  T(2, '식비', '배달의민족 · 19:30', 23900), T(3, '쇼핑', '올리브영 · 18:20', 32000), T(4, '데이트', '데이트 CGV · 20:00', 28000),
  T(5, '식비', 'GS25 · 22:05', 4800), T(6, '생활', '다이소 · 14:30', 11000), T(7, '카페', '메가커피 · 09:10', 2000),
  T(8, '식비', '한솥도시락 · 12:20', 6900), T(9, '데이트', '데이트 이자카야 · 21:00', 64000), T(10, '교통', '티머니 충전', 30000),
  T(11, '식비', '맥도날드 · 13:00', 9800), T(12, '쇼핑', '무신사 · 21:40', 59000), T(13, '카페', '투썸플레이스 · 15:20', 7500),
  T(14, '식비', '쿠팡이츠 · 20:10', 18500), T(15, '기타', '네이버페이 · 22:31', 27800), T(16, '기타', '쿠팡 · 10:02', 14900),
];
const fixed = [['월세', 550000, '주거'], ['관리비', 120000, '주거'], ['SKT 통신비', 55000, '통신'], ['넷플릭스', 17000, '구독'], ['실손보험', 89000, '보험'], ['적금', 300000, '저축']]
  .map(([name, amount, category], i) => ({ id: i + 1, owner: 'a', name, amount, category, is_active: true }));
const me = { owner: 'a', display_name: '민지', payday: 25, payday_rule: 'before', setup_done: true, settings: { saveGoal: 300000, salary: 3200000, smsOk: true, checklistHidden: true } };
const sj = { owner: 'b', display_name: '준호', payday: 25, payday_rule: 'before', setup_done: true, settings: {} };

const SHOTS = [
  ['home', '이번 달, 얼마 더 써도 될까?', '월급날까지 하루에 쓸 수 있는 돈을 알려 줘요'],
  ['auto', '결제하면 알아서 기록돼요', '은행·카드 알림이 오면 바로 가계부에'],
  ['tx', '쓴 돈은 한눈에', '날짜별로, 카테고리별로'],
  ['review', '애매한 건 한 번만 물어봐요', '한 번 정리하면 다음부턴 알아서'],
  ['fixed', '고정지출은 미리 빼 두고', '이번 달 빠져나갔는지 바로 보여요'],
  ['chat', '말로 고치고, 사진으로 넣고', '캡처 한 장이면 내역 정리 끝'],
  ['goal', '남길 돈, 돼지가 지켜 줘요', '목표를 정하면 지키고 있는지 알려 줘요'],
];

async function appShots(b, platform) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, userAgent: platform === 'ios' ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148' : 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Mobile Safari/537.36' });
  await ctx.addInitScript(p => { window.GagyebuApp = { isApp: () => true, platform: () => p, status: () => JSON.stringify({ linked: true, listener: true }), setKey() {}, openListenerSettings() {}, openStatus() {} }; }, platform);
  const p = await ctx.newPage();
  await p.route('**/*', r => {
    const u = new URL(r.request().url()), fp = path.join(ROOT, u.pathname);
    if (u.pathname === '/') return r.fulfill({ contentType: 'text/html', body: html });
    if (u.pathname === '/api/account') return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ owner: 'a', household: 'h', members: ['a', 'b'], email: 'demo@example.com' }) });
    if (u.pathname === '/api/profiles' && r.request().method() === 'GET') return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ me: 'a', household: 'h', profiles: [me, sj], people: { a: { tx, fixed, cats, assets: [] }, b: { tx: [], fixed: [], cats, assets: [] } } }) });
    if (/^\/(icons|fonts|guide)\//.test(u.pathname) && fs.existsSync(fp)) return r.fulfill({ path: fp });
    return r.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  await p.goto('http://app.test/'); await p.evaluate(() => localStorage.setItem('gw_app_token', 'T'));
  await p.goto('http://app.test/'); await p.waitForTimeout(1500);
  const clean = () => p.evaluate(() => { document.querySelectorAll('.mm,.rc,.toast').forEach(e => e.remove()); window.scrollTo(0, 0); });
  const out = {};
  const snap = async (k, fn) => { await fn(); await p.waitForTimeout(900); await clean(); await p.waitForTimeout(150); out[k] = await p.screenshot(); };
  await snap('home', () => p.evaluate(() => go('home')));
  await snap('auto', async () => {
    await p.evaluate(pl => { S.profile.settings = { ...(S.profile.settings || {}), smsOk: false }; openSetupFlow(pl === 'ios' ? [2] : ['android']); if (pl === 'ios') setTimeout(() => { S.setup.sgIdx_sc = 15; renderSetup(); }, 300); }, platform);
  });
  await p.evaluate(() => { S.profile.settings = { ...(S.profile.settings || {}), smsOk: true }; S.setup = null; });
  await snap('tx', () => p.evaluate(() => go('tx')));
  await snap('review', () => p.evaluate(() => go('review')));
  await snap('fixed', () => p.evaluate(() => go('fixed')));
  await snap('chat', () => p.evaluate(() => {
    go('chat');
    CH.msgs = [
      { role: 'user', content: '네이버페이 27,800원은 생활비야' },
      { role: 'assistant', content: '네이버페이 27,800원을 생활로 바꿨어요. 다음부터 비슷한 결제도 생활로 넣을게요.' },
      { role: 'user', content: '이번 달 카페에 얼마 썼어?' },
      { role: 'assistant', content: '이번 달 카페에 15,800원 썼어요. 지난달보다 6,200원 적어요 ☕️' },
    ]; CH.shown = CH.msgs.length; renderChat();
  }));
  await snap('goal', () => p.evaluate(() => openGoal()));
  await ctx.close();
  return out;
}

function frame(img, title, sub, W, H) {
  const pw = Math.round(W * 0.78), top = Math.round(H * (W / H > 0.5 ? 0.25 : 0.24));
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  @font-face{font-family:P;src:url(file://${ROOT}/fonts/Pretendard-Bold.otf);font-weight:700}
  @font-face{font-family:P;src:url(file://${ROOT}/fonts/Pretendard-Regular.otf);font-weight:400}
  html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden}
  body{background:radial-gradient(120% 70% at 50% 0%,#2a5cff 0%,#173a9e 38%,#101014 78%);font-family:P,sans-serif;color:#fff;text-align:center}
  h1{margin:${Math.round(H * 0.075)}px 0 0;font-size:${Math.round(W * 0.072)}px;font-weight:700;letter-spacing:-.03em;line-height:1.25}
  p{margin:${Math.round(H * 0.014)}px 0 0;font-size:${Math.round(W * 0.042)}px;opacity:.8;letter-spacing:-.02em}
  .ph{position:absolute;left:${(W - pw) / 2}px;top:${top}px;width:${pw}px;border-radius:${Math.round(pw * 0.11)}px;overflow:hidden;
      box-shadow:0 0 0 ${Math.max(4, Math.round(W * 0.014))}px #26262c,0 30px 80px rgba(0,0,0,.55)}
  .ph img{display:block;width:100%}
  </style></head><body><h1>${title}</h1><p>${sub}</p><div class="ph"><img src="data:image/png;base64,${img.toString('base64')}"></div></body></html>`;
}

(async () => {
  const b = await chromium.launch();
  for (const [platform, prefix, W, H] of [['android', 'play', 360, 640], ['ios', 'appstore', 440, 956]]) {
    const shots = await appShots(b, platform);
    const pg = await (await b.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 3 })).newPage();
    for (const [i, [k, t, s]] of SHOTS.entries()) {
      await pg.setContent(frame(shots[k], t, s, W, H)); await pg.waitForTimeout(250);
      const f = path.join(OUT, `${prefix}-${i + 1}-${k}.png`);
      await pg.screenshot({ path: f }); console.log(f);
    }
  }
  await b.close();
})();
