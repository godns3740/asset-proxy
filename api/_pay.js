// 결제: 상품, 스위치, 구매 확인(애플·구글·웹 PG 자리), 지급, 중복 방지
//
// 스위치 (Vercel 환경변수)
//   PAY_ON=1            결제 열기. 없으면 모든 화면에서 결제가 숨겨져요 (지금처럼)
//   PAY_WEB=1           웹(PG) 결제도 열기 (PG 계약·연동 뒤)
// 애플 (StoreKit 2): 별도 키 필요 없음. 앱이 보낸 서명된 거래(JWS)를 애플 루트 인증서까지 확인해요
//   APPLE_BUNDLE_ID     (기본 app.gagyebu)
// 구글 (Play 결제): 서비스 계정으로 구매를 조회하고, 확인되면 서버에서 소진(consume)해요
//   GOOGLE_PLAY_SA_JSON 서비스 계정 키 JSON (그대로, 또는 base64)
//   GOOGLE_PLAY_PACKAGE (기본 app.gagyebu)
// DB: docs/supabase-payments.sql 의 app_purchases 표 (같은 구매를 두 번 지급하지 않게)
import { X509Certificate, createHash, createPrivateKey, sign, verify } from 'crypto';
import { addCredits } from './_ai.js';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const headers = (extra = {}) => ({ apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...extra });
const enc = encodeURIComponent;
const env = k => String(process.env[k] || '').trim();

// ── 상품 (세 곳 모두 같은 ID) ──
// price: 플랫폼별 가격(원, 부가세 포함). 앱에서는 스토어가 알려 주는 가격을 그대로 보여 줘요 (여기 값은 안내·기록용)
export const PRODUCTS = {
  hide5: { name: '숨기기 5회', grant: { hide: 5 }, price: { web: 4000, apple: 4400, google: 4400 } },
  ai_m: { name: 'AI 토큰 50만', grant: { ai: 500_000 }, price: { web: 9900, apple: 11000, google: 11000 } },
  ai_l: { name: 'AI 토큰 150만', grant: { ai: 1_500_000 }, price: { web: 24900, apple: 29000, google: 29000 } },
};

export function payConfig() {
  const on = env('PAY_ON') === '1';
  return {
    on,
    web: on && env('PAY_WEB') === '1',
    products: Object.entries(PRODUCTS).map(([id, p]) => ({ id, name: p.name, grant: p.grant, price: p.price })),
  };
}

// 스토어에 넘기는 '이 계정' 표시 (개인정보가 아닌 해시). 애플은 UUID 모양, 구글은 64자 이내
export const payAccount = owner => createHash('sha256').update('mm-pay:' + owner).digest('hex');
export function payUuid(owner) {
  const h = payAccount(owner);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// ── 지급 (구매 기록을 먼저 남기고, 처음일 때만 지급) ──
async function loadSettings(who) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/profiles?select=settings&owner=eq.${enc(who)}`, { headers: headers() });
  return ((((await r.json().catch(() => [])) || [])[0]) || {}).settings || {};
}
async function grant(owner, product) {
  const g = PRODUCTS[product].grant;
  if (g.ai) await addCredits(owner, g.ai);
  if (g.hide) {
    const s = await loadSettings(owner);
    const hideCredits = Math.max(0, Number(s.hideCredits) || 0) + g.hide;
    const r = await fetch(`${SUPABASE_URL}/rest/v1/profiles?owner=eq.${enc(owner)}`, { method: 'PATCH', headers: headers(), body: JSON.stringify({ settings: { ...s, hideCredits } }) });
    if (!r.ok) throw new Error('지급하지 못했어요');
  }
}
// 이미 지급한 구매면 { again: true }
async function record({ id, owner, platform, product, amount, env: envName, raw }) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/app_purchases`, {
    method: 'POST', headers: headers(),
    body: JSON.stringify({ id, owner, platform, product, amount: amount || null, env: envName || null, raw: raw || null }),
  });
  if (r.status === 409) {
    const ex = await fetch(`${SUPABASE_URL}/rest/v1/app_purchases?select=owner&id=eq.${enc(id)}`, { headers: headers() }).then(x => x.json()).catch(() => []);
    if (ex[0] && ex[0].owner !== owner) throw new Error('다른 계정의 구매예요');
    return { again: true };
  }
  if (!r.ok) throw new Error('구매 기록을 남기지 못했어요 (DB 표 확인: docs/supabase-payments.sql)');
  return { again: false };
}
async function settle(p) {
  const { again } = await record(p);
  if (!again) {
    try { await grant(p.owner, p.product); }
    catch (e) { await fetch(`${SUPABASE_URL}/rest/v1/app_purchases?id=eq.${enc(p.id)}`, { method: 'DELETE', headers: headers() }); throw e; }
  }
  const s = await loadSettings(p.owner);
  return { ok: true, again, product: p.product, hideCredits: Math.max(0, Number(s.hideCredits) || 0) };
}

// ── 애플: StoreKit 2 거래 JWS 확인 ──
// Apple Root CA - G3 의 SHA-256 지문
const APPLE_ROOT_G3 = '63343ABFB89A6A03EBB57E9B3F5FA7BE7C4F5C756F3017B3A8C488C3653E9179';
const fp = c => c.fingerprint256.replace(/:/g, '').toUpperCase();
export function verifyAppleJws(jws) {
  const [h, p, s] = String(jws || '').split('.');
  if (!h || !p || !s) throw new Error('구매 정보가 이상해요');
  const head = JSON.parse(Buffer.from(h, 'base64url'));
  if (head.alg !== 'ES256' || !Array.isArray(head.x5c) || head.x5c.length < 3) throw new Error('구매 서명이 이상해요');
  const [leaf, mid, root] = head.x5c.slice(0, 3).map(b => new X509Certificate(Buffer.from(b, 'base64')));
  if (fp(root) !== APPLE_ROOT_G3) throw new Error('애플 인증서가 아니에요');
  if (!mid.verify(root.publicKey) || !leaf.verify(mid.publicKey)) throw new Error('구매 인증서가 맞지 않아요');
  if (!leaf.checkIssued(mid) || !mid.checkIssued(root)) throw new Error('구매 인증서가 맞지 않아요');
  const ok = verify('sha256', Buffer.from(`${h}.${p}`), { key: leaf.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'));
  if (!ok) throw new Error('구매 서명이 맞지 않아요');
  return JSON.parse(Buffer.from(p, 'base64url'));
}

export async function confirmApple(owner, jws) {
  const t = verifyAppleJws(jws);
  const bundle = env('APPLE_BUNDLE_ID') || 'app.gagyebu';
  if (t.bundleId !== bundle) throw new Error('다른 앱의 구매예요');
  if (!PRODUCTS[t.productId]) throw new Error('모르는 상품이에요');
  if (t.revocationDate) throw new Error('취소된 구매예요');
  if (t.appAccountToken && String(t.appAccountToken).toLowerCase() !== payUuid(owner)) throw new Error('다른 계정의 구매예요');
  return settle({ id: 'apple:' + t.transactionId, owner, platform: 'apple', product: t.productId, amount: t.price ? Math.round(t.price / 1000) : null, env: t.environment, raw: { originalTransactionId: t.originalTransactionId, storefront: t.storefront, currency: t.currency } });
}

// 애플 서버 알림 (환불): App Store Connect → 앱 정보 → App Store 서버 알림 URL = https://<주소>/api/account?action=pay-apple-notify
export async function appleNotify(signedPayload) {
  const n = verifyAppleJws(signedPayload);
  if (n.notificationType !== 'REFUND' || !n.data || !n.data.signedTransactionInfo) return { ok: true, ignored: n.notificationType };
  const t = verifyAppleJws(n.data.signedTransactionInfo);
  return refund('apple:' + t.transactionId);
}

// 환불되면: 기록에 표시하고, 남아 있는 만큼 회수 (0 아래로는 안 내려가요)
async function refund(id) {
  const rows = await fetch(`${SUPABASE_URL}/rest/v1/app_purchases?select=owner,product,refunded_at&id=eq.${enc(id)}`, { headers: headers() }).then(r => r.json()).catch(() => []);
  const row = rows[0];
  if (!row || row.refunded_at) return { ok: true, ignored: 'none' };
  await fetch(`${SUPABASE_URL}/rest/v1/app_purchases?id=eq.${enc(id)}`, { method: 'PATCH', headers: headers(), body: JSON.stringify({ refunded_at: new Date().toISOString() }) });
  const g = (PRODUCTS[row.product] || {}).grant || {};
  const s = await loadSettings(row.owner), next = { ...s };
  if (g.hide) next.hideCredits = Math.max(0, (Number(s.hideCredits) || 0) - g.hide);
  if (g.ai && Array.isArray(s.aiLots)) {
    let take = g.ai;
    next.aiLots = [...s.aiLots].sort((a, b) => String(b.exp).localeCompare(String(a.exp))).map(l => { const t = Math.min(Number(l.left) || 0, take); take -= t; return { ...l, left: (Number(l.left) || 0) - t }; }).filter(l => l.left > 0);
  }
  await fetch(`${SUPABASE_URL}/rest/v1/profiles?owner=eq.${enc(row.owner)}`, { method: 'PATCH', headers: headers(), body: JSON.stringify({ settings: next }) });
  return { ok: true, refunded: id };
}

// ── 구글: Play Developer API ──
function serviceAccount() {
  let raw = env('GOOGLE_PLAY_SA_JSON');
  if (!raw) return null;
  if (!raw.startsWith('{')) raw = Buffer.from(raw, 'base64').toString('utf8');
  try { return JSON.parse(raw); } catch (e) { return null; }
}
let gTok = { at: 0, token: '' };
async function googleToken() {
  if (gTok.token && Date.now() - gTok.at < 50 * 60e3) return gTok.token;
  const sa = serviceAccount();
  if (!sa) throw new Error('구글 결제 확인 준비가 안 됐어요 (GOOGLE_PLAY_SA_JSON)');
  const now = Math.floor(Date.now() / 1000), b = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b({ alg: 'RS256', typ: 'JWT' })}.${b({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/androidpublisher', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
  const jwt = `${unsigned}.${sign('RSA-SHA256', Buffer.from(unsigned), createPrivateKey(sa.private_key)).toString('base64url')}`;
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error('구글 인증에 실패했어요');
  gTok = { at: Date.now(), token: j.access_token };
  return j.access_token;
}

export async function confirmGoogle(owner, productId, purchaseToken) {
  if (!PRODUCTS[productId]) throw new Error('모르는 상품이에요');
  const pkg = env('GOOGLE_PLAY_PACKAGE') || 'app.gagyebu';
  const base = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${enc(pkg)}/purchases/products/${enc(productId)}/tokens/${enc(purchaseToken)}`;
  const auth = { Authorization: `Bearer ${await googleToken()}` };
  const r = await fetch(base, { headers: auth });
  const g = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('구글 구매를 확인하지 못했어요');
  if (g.purchaseState !== 0) throw new Error(g.purchaseState === 2 ? '결제가 아직 끝나지 않았어요' : '취소된 구매예요');
  if (g.obfuscatedExternalAccountId && g.obfuscatedExternalAccountId !== payAccount(owner)) throw new Error('다른 계정의 구매예요');
  const out = await settle({ id: 'google:' + (g.orderId || createHash('sha256').update(purchaseToken).digest('hex')), owner, platform: 'google', product: productId, env: g.purchaseType === 0 ? 'test' : 'production', raw: { regionCode: g.regionCode } });
  // 소모품이라 소진해야 다시 살 수 있어요 (이미 소진했으면 구글이 오류를 줘도 괜찮아요)
  if (g.consumptionState !== 1) await fetch(`${base}:consume`, { method: 'POST', headers: auth }).catch(() => {});
  return out;
}

// ── 웹 PG 자리 ──
// PG 계약 뒤 여기에 '결제 승인' 호출을 넣어요. 예) 토스페이먼츠: POST https://api.tosspayments.com/v1/payments/confirm
//   { paymentKey, orderId, amount } + Basic 인증(시크릿 키) → 승인되면 settle({ id: 'web:' + paymentKey, ... })
// 금액은 반드시 서버의 PRODUCTS[id].price.web 과 비교해요 (화면에서 바꾼 금액을 믿지 않기)
export async function confirmWeb(owner, body) {
  const product = String(body.product || '');
  if (!PRODUCTS[product]) throw new Error('모르는 상품이에요');
  const e = new Error('웹 결제는 준비 중이에요'); e.status = 503; throw e;
}
