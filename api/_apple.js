// Apple로 로그인 (웹: Services ID + 리다이렉트, 아이폰 앱: 네이티브 창 → 번들 ID)
// 환경변수 (Vercel, 전부 Secret):
//   APPLE_TEAM_ID       팀 ID (10자리)
//   APPLE_KEY_ID        'Sign in with Apple' 키 ID
//   APPLE_PRIVATE_KEY   그 키 .p8 파일 내용 (줄바꿈 그대로, 또는 \n)
//   APPLE_SERVICES_ID   웹 로그인용 Services ID (예: app.gagyebu.signin)
//   APPLE_BUNDLE_ID     아이폰 앱 번들 ID (기본 app.gagyebu)
// 애플에 등록할 Return URL: https://<주소>/auth/apple
import { createPublicKey, createPrivateKey, createHash, sign, verify, createCipheriv, createDecipheriv, randomBytes } from 'crypto';

const env = k => String(process.env[k] || '').trim();
const privKey = () => env('APPLE_PRIVATE_KEY').replace(/\\n/g, '\n');
export const BUNDLE_ID = () => env('APPLE_BUNDLE_ID') || 'app.gagyebu';
export const SERVICES_ID = () => env('APPLE_SERVICES_ID');
const coreReady = () => !!(env('APPLE_TEAM_ID') && env('APPLE_KEY_ID') && privKey());
export const appleReady = () => ({ web: coreReady() && !!SERVICES_ID(), native: coreReady() });

const b64u = b => Buffer.from(b).toString('base64url');
const unb64u = s => Buffer.from(String(s), 'base64url');

// 애플에 보내는 client_secret: ES256 JWT (5분)
export function clientSecret(clientId) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: 'ES256', kid: env('APPLE_KEY_ID'), typ: 'JWT' }));
  const body = b64u(JSON.stringify({ iss: env('APPLE_TEAM_ID'), iat: now, exp: now + 300, aud: 'https://appleid.apple.com', sub: clientId }));
  const sig = sign('sha256', Buffer.from(`${head}.${body}`), { key: createPrivateKey(privKey()), dsaEncoding: 'ieee-p1363' });
  return `${head}.${body}.${b64u(sig)}`;
}

let keysCache = { at: 0, keys: [] };
async function appleKeys(force) {
  if (!force && Date.now() - keysCache.at < 3600e3 && keysCache.keys.length) return keysCache.keys;
  const r = await fetch('https://appleid.apple.com/auth/keys');
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !Array.isArray(j.keys)) throw new Error('애플 키를 받지 못했어요');
  keysCache = { at: Date.now(), keys: j.keys };
  return j.keys;
}

// id_token 검증: 서명(RS256), 발급자, 대상(aud), 만료, (있으면) nonce
export async function verifyIdToken(idToken, audiences, nonce) {
  const [h, p, s] = String(idToken || '').split('.');
  if (!h || !p || !s) throw new Error('애플 로그인 정보가 이상해요');
  const head = JSON.parse(unb64u(h)), body = JSON.parse(unb64u(p));
  if (head.alg !== 'RS256') throw new Error('애플 로그인 정보가 이상해요');
  let jwk = (await appleKeys()).find(k => k.kid === head.kid);
  if (!jwk) jwk = (await appleKeys(true)).find(k => k.kid === head.kid);
  if (!jwk) throw new Error('애플 키를 찾지 못했어요');
  const ok = verify('RSA-SHA256', Buffer.from(`${h}.${p}`), createPublicKey({ key: jwk, format: 'jwk' }), unb64u(s));
  if (!ok) throw new Error('애플 로그인 서명이 맞지 않아요');
  if (body.iss !== 'https://appleid.apple.com') throw new Error('애플 로그인 발급자가 달라요');
  if (!audiences.includes(body.aud)) throw new Error('애플 로그인 대상이 달라요');
  if (!(body.exp * 1000 > Date.now() - 60e3)) throw new Error('애플 로그인 시간이 지났어요');
  if (nonce && body.nonce !== nonce) throw new Error('애플 로그인 확인값이 달라요');
  if (!body.sub) throw new Error('애플 계정 정보가 없어요');
  return { sub: String(body.sub), email: body.email ? String(body.email) : '', aud: body.aud };
}

// 인가 코드 → 토큰 (refresh_token 은 탈퇴할 때 연결 해제에 써요)
export async function exchangeCode(code, clientId, redirectUri) {
  const form = new URLSearchParams({ client_id: clientId, client_secret: clientSecret(clientId), code: String(code), grant_type: 'authorization_code' });
  if (redirectUri) form.set('redirect_uri', redirectUri);
  const r = await fetch('https://appleid.apple.com/auth/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('애플 인증에 실패했어요' + (j.error ? ` (${j.error})` : ''));
  return j;   // { id_token, refresh_token, access_token }
}

export async function revoke(refreshToken, clientId) {
  if (!refreshToken || !coreReady()) return false;
  const form = new URLSearchParams({ client_id: clientId, client_secret: clientSecret(clientId), token: refreshToken, token_type_hint: 'refresh_token' });
  const r = await fetch('https://appleid.apple.com/auth/revoke', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form }).catch(() => null);
  return !!(r && r.ok);
}

// refresh_token 은 DB에 암호화해서 보관 (키는 APPLE_PRIVATE_KEY 에서 만듦)
const sealKey = () => createHash('sha256').update('mm-apple-seal:' + privKey()).digest();
export function seal(text) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', sealKey(), iv);
  const out = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), out].map(b => b.toString('base64url')).join('.');
}
export function unseal(s) {
  try {
    const [iv, tag, data] = String(s).split('.').map(x => Buffer.from(x, 'base64url'));
    const d = createDecipheriv('aes-256-gcm', sealKey(), iv); d.setAuthTag(tag);
    return Buffer.concat([d.update(data), d.final()]).toString('utf8');
  } catch (e) { return ''; }
}
