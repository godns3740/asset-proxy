import { randomBytes } from 'crypto';
import { sendMail } from './_mail.js';
import { requireAuth, dbHeaders, DB, hashToken, newToken, hashPassword, checkPassword, isLegacyUser, tooMany, failed, passed, clientIp } from './_auth.js';
import { supportAction, adminAction, deleteOwnerData, isAdmin } from './_support.js';
import { appleReady, verifyIdToken, exchangeCode, revoke as appleRevoke, seal, unseal, SERVICES_ID, BUNDLE_ID } from './_apple.js';
import { payConfig, payAccount, payUuid, confirmApple, confirmGoogle, appleNotify } from './_pay.js';

// 계정: 회원가입·로그인·로그아웃, 단축어 키, 함께 쓰기(초대 코드)
// POST /api/account?action=signup  { email, password, name }        → { token }
// POST /api/account?action=login   { email, password }              → { token }
// POST /api/account?action=logout                                    (이 기기 토큰 삭제)
// GET  /api/account                                                  → { owner, email, household, members }
// POST /api/account?action=link    { email, password }   기존 비밀번호 사용자가 이메일 로그인 추가
// POST /api/account?action=reset-request { email }         비밀번호 재설정 메일 (가입 여부와 상관없이 같은 답)
// POST /api/account?action=reset   { token, password }      메일의 링크로 새 비밀번호 → { token } (다른 기기는 로그아웃)
// POST /api/account?action=sms-token  { device? }       → { token }   문자 키 새로 만들기 (같은 기기의 예전 키는 사용 중지, device 'android' = 연결 앱)
// POST /api/account?action=invite                       → { code, expires_at }
// POST /api/account?action=join    { code }             초대 코드로 그룹 합치기
// POST /api/account?action=leave                        그룹에서 나가기 (내 데이터는 그대로)
// POST /api/account?action=delete  { password | confirm } 회원 탈퇴: 내 데이터 전부 삭제 (예전 비밀번호 사용자는 불가, 카카오로만 가입했으면 confirm '탈퇴')
// 카카오 로그인 (환경변수 KAKAO_REST_KEY, 선택 KAKAO_CLIENT_SECRET. 카카오에 등록할 Redirect URI: https://<주소>/auth/kakao)
// POST /api/account?action=kakao-start { mode: 'login'|'link' } → { url, state }  (link 는 로그인 필요)
// GET  /auth/kakao?code&state  (= ?action=kakao-callback)  카카오가 돌려보내는 곳. 결과를 기록하고 안내 화면
// POST /api/account?action=kakao-poll  { state }         → { pending } | { token, isNew } | { linked }
// POST /api/account?action=kakao-unlink                   카카오 연결 끊기 (다른 로그인 방법이 있을 때만)
// 구글 로그인 (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET. 구글에 등록할 리디렉션 URI: https://<주소>/auth/google)
// POST /api/account?action=google-start { mode } → { url, state }, GET /auth/google (= google-callback), 결과는 kakao-poll, google-unlink
// 이메일 가입은 닫혀 있어요 (EMAIL_SIGNUP=1 이면 다시 열림)
// Apple 로그인 (api/_apple.js 의 환경변수. 애플에 등록할 Return URL: https://<주소>/auth/apple)
// POST /api/account?action=apple-start  { mode }        → { url, state }   웹: 애플 화면으로 (결과는 kakao-poll 로 받아요)
// POST /auth/apple  (= ?action=apple-callback)          애플이 form_post 로 돌려보내는 곳
// POST /api/account?action=apple-native { idToken, code, name, mode }  아이폰 앱 네이티브 창 → { token, isNew } | { linked }
// POST /api/account?action=apple-unlink                  애플 연결 끊기 (다른 로그인 방법이 있을 때만, 애플 쪽 연결도 해제)
// GET  /api/account?action=config                        → { apple: { web, native }, pay }   (로그인 없이: 화면에 버튼을 보일지)
// 결제 (api/_pay.js): pay-apple { jws } · pay-google { product, token } → { ok, product, hideCredits }
// POST /api/account?action=pay-apple-notify { signedPayload }   애플 서버 알림 (환불)
// 문의하기·기록 못 한 알림(support*)과 운영자 화면(admin*): api/_support.js
const enc = encodeURIComponent;
const db = (path, opts = {}) => fetch(`${DB()}/${path}`, { ...opts, headers: dbHeaders() });
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const fail = (res, status, message) => res.status(status).json({ error: message, message });
const dbMissing = msg => /does not exist|relation|column|Could not find the table|schema cache/.test(String(msg));
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function issueToken(owner, kind = 'login', label = null) {
  const token = newToken();
  const r = await db('app_tokens', { method: 'POST', body: JSON.stringify({ token_hash: hashToken(token), owner, kind, label }) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || 'token');
  return token;
}
// 비밀번호 재설정 메일 (가계부 전용 메일 계정으로 보냄: api/_mail.js)
const RESET_MIN = 60;
async function sendResetMail(to, link) {
  await sendMail({
    to, subject: '[머니머니] 비밀번호 다시 정하기',
    text: `아래 링크를 눌러 새 비밀번호를 정해 주세요. 링크는 ${RESET_MIN}분 동안 한 번만 쓸 수 있어요.\n\n${link}\n\n직접 요청하지 않았다면 이 메일은 무시해 주세요. 비밀번호는 바뀌지 않아요.`,
    html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#191f28">
      <h2 style="font-size:20px;margin:0 0 12px">비밀번호 다시 정하기</h2>
      <p style="font-size:15px;line-height:1.6;color:#4e5968">아래 버튼을 눌러 새 비밀번호를 정해 주세요. 링크는 ${RESET_MIN}분 동안 한 번만 쓸 수 있어요.</p>
      <p style="margin:24px 0"><a href="${link}" style="display:inline-block;background:#3182f6;color:#fff;text-decoration:none;padding:14px 22px;border-radius:12px;font-weight:600">새 비밀번호 정하기</a></p>
      <p style="font-size:13px;line-height:1.6;color:#8b95a1">직접 요청하지 않았다면 이 메일은 무시해 주세요. 비밀번호는 바뀌지 않아요.</p></div>`,
  });
}

async function sendReset(req, owner, email) {
  await db(`app_tokens?owner=eq.${enc(owner)}&kind=eq.reset`, { method: 'DELETE' });
  const tok = await issueToken(owner, 'reset', '비밀번호 재설정');
  const origin = `https://${req.headers['x-forwarded-host'] || req.headers.host}`;
  await sendResetMail(email, `${origin}/#reset=${tok}`);
}

// ── 카카오 로그인 ──
// 연결 기록: app_tokens 에 kind 'kakao', token_hash 'kakao:'+sha256(카카오 회원번호) (로그인 토큰 해시와 모양이 달라 로그인에 쓸 수 없음)
// 진행 중 표시: kind 'kstate', token_hash sha256(state), label 'login'|'link' → 끝나면 'done:login[:new]'|'done:link'|'err:메시지'
const KAKAO_MIN = 10;
const kakaoIdHash = id => 'kakao:' + hashToken('kakao:' + id);
const kakaoRedirect = req => `https://${req.headers['x-forwarded-host'] || req.headers.host}/auth/kakao`;
async function kakaoState(state) {
  const h = hashToken(state);
  const r = await db(`app_tokens?select=owner,kind,label,token_hash,created_at&token_hash=eq.${h}&limit=1`);
  const t = r.ok ? (await r.json())[0] : null;
  if (!t || t.token_hash !== h || t.kind !== 'kstate' || Date.now() - new Date(t.created_at).getTime() > KAKAO_MIN * 60e3) return null;
  return { ...t, h };
}
async function kakaoUser(req, code) {
  const form = new URLSearchParams({ grant_type: 'authorization_code', client_id: process.env.KAKAO_REST_KEY, redirect_uri: kakaoRedirect(req), code });
  if (process.env.KAKAO_CLIENT_SECRET) form.set('client_secret', process.env.KAKAO_CLIENT_SECRET);
  const tr = await fetch('https://kauth.kakao.com/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' }, body: form });
  const tk = await tr.json().catch(() => ({}));
  if (!tr.ok || !tk.access_token) throw new Error('카카오 인증에 실패했어요' + (tk.error_code ? ` (${tk.error_code})` : ''));
  const ur = await fetch('https://kapi.kakao.com/v2/user/me', { headers: { Authorization: `Bearer ${tk.access_token}` } });
  const u = await ur.json().catch(() => ({}));
  if (!ur.ok || !u.id) throw new Error('카카오 정보를 받지 못했어요');
  const nick = (u.kakao_account && u.kakao_account.profile && u.kakao_account.profile.nickname) || (u.properties && u.properties.nickname) || '';
  return { id: String(u.id), nick: String(nick).trim().slice(0, 20) };
}
// 소셜 로그인 결과 화면 (카카오·애플 공통). 일반 브라우저면 바로 가계부로, 앱에서 넘어온 경우엔 돌아가는 버튼
function authPage(res, title, msg, state) {
    const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>머니머니</title>
<link rel="stylesheet" href="/fonts/pretendard/pretendardvariable-dynamic-subset.css">
<style>body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#101014;color:#f2f4f6;font-family:'Pretendard Variable',Pretendard,-apple-system,system-ui,sans-serif;letter-spacing:-.012em;text-align:center;padding:24px;box-sizing:border-box}
img{width:72px;height:72px;border-radius:18px;margin-bottom:18px}h1{font-size:22px;margin:0 0 10px}p{color:#8b95a1;font-size:15px;line-height:1.6;margin:0 0 24px;word-break:keep-all}h1{word-break:keep-all}
a{display:inline-block;background:#3182f6;color:#fff;text-decoration:none;padding:14px 22px;border-radius:14px;font-weight:600;margin:4px}</style></head>
<body><img src="/icons/icon-192.png" alt=""><h1>${esc(title)}</h1><p>${esc(msg).replace(/\n/g, '<br>')}</p><div id="act"></div>
<script>(function(){var st=${JSON.stringify(state || '').replace(/</g, '\\u003c')},k=null;try{k=JSON.parse(localStorage.getItem('mm_kakao')||'null')}catch(e){}
if(st&&k&&k.state===st&&!k.ext){location.replace('/#kakao='+encodeURIComponent(st));return}
var a=document.getElementById('act'),fr=(st.split('.').pop()||'');
if(fr==='pwa'){document.querySelector('p').innerHTML='이 창을 닫고<br>홈 화면의 <b>머니머니</b>로 돌아가 주세요.';a.innerHTML='';return}
if(fr==='web'){a.innerHTML='<a href="/">머니머니 열기</a>';return}
if(/Android/i.test(navigator.userAgent))a.innerHTML='<a href="intent://open#Intent;scheme=gagyebu;package=app.gagyebu;end">머니머니 앱으로 돌아가기</a>';
else if(/iPhone|iPad/.test(navigator.userAgent))a.innerHTML='<a href="gagyebu://open">머니머니 앱으로 돌아가기</a><a href="/" style="background:#2b2b33">웹에서 열기</a>';
else a.innerHTML='<a href="/">머니머니 열기</a>';})();</script></body></html>`);
}
// 카카오·구글 공통: 돌아온 code 로 회원을 찾거나 만들고 결과를 진행 기록에 남김
async function socialCallback(req, res, P) {
  const q = req.query || {};
  const page = (title, msg, state) => authPage(res, title, msg, state);
  const state = String(q.state || '');
  const st = state ? await kakaoState(state) : null;
  const N = P.name;
  if (!st || !/^(login|link)$/.test(st.label || '')) return page('다시 시도해 주세요', `로그인 시간이 지났어요.\n머니머니에서 ${N} 로그인을 다시 눌러 주세요.`, '');
  const finish = async (label, owner) => { await db(`app_tokens?token_hash=eq.${st.h}`, { method: 'PATCH', body: JSON.stringify(owner ? { label, owner } : { label }) }); };
  if (q.error || !q.code) { await finish(`err:${N} 로그인을 취소했어요`); return page('취소했어요', '머니머니로 돌아가 주세요.', state); }
  try {
    const k = await P.user(req, String(q.code));
    const idh = P.idHash(k.id);
    const found = await db(`app_tokens?select=owner,token_hash&token_hash=eq.${enc(idh)}&kind=eq.${P.kind}&limit=1`).then(r => r.json());
    const linkedOwner = Array.isArray(found) && found[0] && found[0].token_hash === idh ? found[0].owner : null;
    if (st.label === 'link') {
      if (linkedOwner && linkedOwner !== st.owner) { await finish(`err:이미 다른 머니머니 계정에 연결된 ${N} 계정이에요`); return page('연결하지 못했어요', `이 ${N} 계정은 이미\n다른 머니머니 계정에 연결돼 있어요.`, state); }
      if (!linkedOwner) {
        await db(`app_tokens?owner=eq.${enc(st.owner)}&kind=eq.${P.kind}`, { method: 'DELETE' });   // 한 계정에 하나씩
        const r = await db('app_tokens', { method: 'POST', body: JSON.stringify({ token_hash: idh, owner: st.owner, kind: P.kind, label: k.label || k.nick || N }) });
        if (!r.ok) throw new Error('연결을 저장하지 못했어요');
      }
      await finish('done:link');
      return page(`${N}${N === '카카오' ? '를' : '을'} 연결했어요`, `이제 ${N}로도 로그인할 수 있어요.\n머니머니로 돌아가 주세요.`, state);
    }
    let owner = linkedOwner, isNew = false;
    if (!owner) {
      // 처음이면 가입: 이름은 닉네임
      owner = 'u_' + randomBytes(6).toString('hex'); isNew = true;
      const pr = await db('profiles', { method: 'POST', body: JSON.stringify({ owner, display_name: k.nick || '나', payday: 25, payday_rule: 'before', settings: {}, setup_done: false, household: 'h-' + owner }) });
      if (!pr.ok) throw new Error('가입하지 못했어요');
      const r = await db('app_tokens', { method: 'POST', body: JSON.stringify({ token_hash: idh, owner, kind: P.kind, label: k.label || k.nick || N }) });
      if (!r.ok) throw new Error('가입하지 못했어요');
    }
    await finish(isNew ? 'done:login:new' : 'done:login', owner);
    return page(isNew ? '가입했어요' : '로그인했어요', '머니머니로 돌아가 주세요.', state);
  } catch (e) {
    console.error(P.kind, e.message);
    await finish('err:' + e.message).catch(() => {});
    return page('로그인하지 못했어요', e.message + '\n다시 시도해 주세요.', state);
  }
}

const KAKAO = { kind: 'kakao', name: '카카오', idHash: kakaoIdHash, user: kakaoUser };
const kakaoCallback = (req, res) => socialCallback(req, res, KAKAO);

// ── 구글 로그인 ──
// 환경변수 GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET (구글 클라우드 콘솔 → OAuth 클라이언트 ID, 웹 애플리케이션)
// 승인된 리디렉션 URI: https://<주소>/auth/google.  연결 기록: kind 'google', token_hash 'google:'+sha256(구글 sub), label 이메일
// 앱 안 웹뷰에서는 구글이 로그인을 막아서, 앱에서는 카카오처럼 바깥 브라우저로 열어요
// 복사할 때 딸려 온 공백·보이지 않는 줄바꿈(U+2028 등)을 잘라 낸다
const GENV = (k) => (process.env[k] || '').trim();
const googleReady = () => !!(GENV('GOOGLE_CLIENT_ID') && GENV('GOOGLE_CLIENT_SECRET'));
const googleIdHash = id => 'google:' + hashToken('google:' + id);
const googleRedirect = req => `https://${req.headers['x-forwarded-host'] || req.headers.host}/auth/google`;
async function googleUser(req, code) {
  const form = new URLSearchParams({ code, client_id: GENV('GOOGLE_CLIENT_ID'), client_secret: GENV('GOOGLE_CLIENT_SECRET'), redirect_uri: googleRedirect(req), grant_type: 'authorization_code' });
  const tr = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form });
  const tk = await tr.json().catch(() => ({}));
  if (!tr.ok || !tk.id_token) throw new Error('구글 인증에 실패했어요' + (tk.error ? ` (${tk.error})` : ''));
  // 구글 토큰 주소에서 (비밀키로) 직접 받은 id_token 이라 서명 확인 없이 내용만 읽어도 돼요. 받는 사람·발급처·만료는 확인
  let c = {};
  try { c = JSON.parse(Buffer.from(tk.id_token.split('.')[1], 'base64url').toString('utf8')); } catch (e) { throw new Error('구글 정보를 읽지 못했어요'); }
  if (c.aud !== GENV('GOOGLE_CLIENT_ID') || !/^(https:\/\/)?accounts\.google\.com$/.test(c.iss || '') || !c.sub || (c.exp && c.exp * 1000 < Date.now())) throw new Error('구글 정보를 확인하지 못했어요');
  return { id: String(c.sub), nick: String(c.given_name || c.name || '').trim().slice(0, 20), label: String(c.email || '').slice(0, 80) };
}
const GOOGLE = { kind: 'google', name: '구글', idHash: googleIdHash, user: googleUser };

// ── Apple 로그인 ──
// 연결 기록: kind 'apple', token_hash 'apple:'+sha256(애플 sub), label 이메일(또는 'Apple')
//           kind 'aref',  token_hash 'aref:'+sha256(sub), label { c: client_id, t: 암호화한 refresh_token }  (탈퇴·연결 해제 때 애플에 알림)
const appleIdHash = sub => 'apple:' + hashToken('apple:' + sub);
const appleRefHash = sub => 'aref:' + hashToken('aref:' + sub);
const appleRedirect = req => `https://${req.headers['x-forwarded-host'] || req.headers.host}/auth/apple`;
async function appleOwnerOf(sub) {
  const idh = appleIdHash(sub);
  const f = await db(`app_tokens?select=owner,token_hash&token_hash=eq.${enc(idh)}&kind=eq.apple&limit=1`).then(r => r.json());
  return Array.isArray(f) && f[0] && f[0].token_hash === idh ? f[0].owner : null;
}
async function appleSave(owner, a, refresh, clientId) {
  await db(`app_tokens?owner=eq.${enc(owner)}&kind=in.(apple,aref)`, { method: 'DELETE' });   // 한 계정에 애플 하나
  const r = await db('app_tokens', { method: 'POST', body: JSON.stringify({ token_hash: appleIdHash(a.sub), owner, kind: 'apple', label: a.email || 'Apple' }) });
  if (!r.ok) throw new Error('애플 연결을 저장하지 못했어요');
  if (refresh) await db('app_tokens', { method: 'POST', body: JSON.stringify({ token_hash: appleRefHash(a.sub), owner, kind: 'aref', label: JSON.stringify({ c: clientId, t: seal(refresh) }) }) });
}
// 애플 쪽 연결 해제 (탈퇴·연결 끊기)
async function appleRevokeFor(owner) {
  const rows = await db(`app_tokens?select=label&owner=eq.${enc(owner)}&kind=eq.aref`).then(r => r.json()).catch(() => []);
  for (const row of rows || []) {
    try { const j = JSON.parse(row.label || '{}'); await appleRevoke(unseal(j.t), j.c); } catch (e) { console.error('apple revoke', e.message); }
  }
}
// 로그인·가입·연결 공통. 결과: { owner, isNew } | { linked: true }
async function appleSignIn(a, { mode, owner: me, name, refresh, clientId }) {
  const linkedOwner = await appleOwnerOf(a.sub);
  if (mode === 'link') {
    if (linkedOwner && linkedOwner !== me) throw new Error('이미 다른 머니머니 계정에 연결된 애플 계정이에요');
    await appleSave(me, a, refresh, clientId);
    return { linked: true };
  }
  if (linkedOwner) {
    if (refresh) await appleSave(linkedOwner, a, refresh, clientId);   // 새 refresh_token 으로 바꿔 둠
    return { owner: linkedOwner, isNew: false };
  }
  // 처음이면 가입. 같은 이메일 계정이 있어도 자동으로 합치지 않아요 (계정 화면에서 직접 연결)
  const owner = 'u_' + randomBytes(6).toString('hex');
  const pr = await db('profiles', { method: 'POST', body: JSON.stringify({ owner, display_name: String(name || '').trim().slice(0, 20) || '나', payday: 25, payday_rule: 'before', settings: {}, setup_done: false, household: 'h-' + owner }) });
  if (!pr.ok) throw new Error('가입하지 못했어요');
  await appleSave(owner, a, refresh, clientId);
  return { owner, isNew: true };
}
const nameOf = n => {
  if (!n) return '';
  if (typeof n === 'string') { try { n = JSON.parse(n); } catch (e) { return n; } }
  const nm = n.name || n;
  return [nm.lastName || nm.familyName, nm.firstName || nm.givenName].filter(Boolean).join('') || '';
};
async function appleCallback(req, res) {
  const b = req.body || {}, q = { ...(req.query || {}), ...(typeof b === 'object' ? b : {}) };
  const page = (title, msg, state) => authPage(res, title, msg, state);
  const state = String(q.state || '');
  const st = state ? await kakaoState(state) : null;
  if (!st || !/^a(login|link)$/.test(st.label || '')) return page('다시 시도해 주세요', '로그인 시간이 지났어요.\n머니머니에서 Apple 로그인을 다시 눌러 주세요.', '');
  const finish = async (label, owner) => { await db(`app_tokens?token_hash=eq.${st.h}`, { method: 'PATCH', body: JSON.stringify(owner ? { label, owner } : { label }) }); };
  if (q.error || !q.code) { await finish('err:Apple 로그인을 취소했어요'); return page('취소했어요', '머니머니로 돌아가 주세요.', state); }
  try {
    const nonce = hashToken('apple-nonce:' + state);
    const a = await verifyIdToken(q.id_token, [SERVICES_ID()], nonce);
    const tk = await exchangeCode(q.code, SERVICES_ID(), appleRedirect(req));
    const r = await appleSignIn(a, { mode: st.label === 'alink' ? 'link' : 'login', owner: st.owner, name: nameOf(q.user), refresh: tk.refresh_token, clientId: SERVICES_ID() });
    if (r.linked) { await finish('done:link'); return page('Apple을 연결했어요', '이제 Apple로도 로그인할 수 있어요.\n머니머니로 돌아가 주세요.', state); }
    await finish(r.isNew ? 'done:login:new' : 'done:login', r.owner);
    return page(r.isNew ? '가입했어요' : '로그인했어요', '머니머니로 돌아가 주세요.', state);
  } catch (e) {
    console.error('apple', e.message);
    await finish('err:' + e.message).catch(() => {});
    return page('로그인하지 못했어요', e.message + '\n다시 시도해 주세요.', state);
  }
}

async function findUser(email) {
  const r = await db(`app_users?select=email,pw_hash,owner&email=eq.${enc(email)}&limit=1`);
  const rows = await r.json();
  if (!r.ok) throw new Error(rows && rows.message);
  return rows[0] || null;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-app-token');
  if (req.method === 'OPTIONS') return res.status(200).end();
  const action = (req.query || {}).action || '';
  const body = req.body || {};
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');

  try {
    // ── 로그인 없이 ──
    if (req.method === 'POST' && action === 'signup') {
      if (process.env.EMAIL_SIGNUP !== '1') return fail(res, 410, '이메일 가입은 받지 않아요. 카카오·애플·구글로 시작해 주세요');
      const name = String(body.name || '').trim().slice(0, 20);
      if (!EMAIL_RE.test(email)) return fail(res, 400, '이메일 형식을 확인해 주세요');
      if (password.length < 8) return fail(res, 400, '비밀번호는 8자 이상으로 해 주세요');
      if (!name) return fail(res, 400, '이름(별명)을 적어 주세요');
      if (await findUser(email)) return fail(res, 409, '이미 가입된 이메일이에요. 로그인해 주세요');
      const owner = 'u_' + randomBytes(6).toString('hex');
      const ur = await db('app_users', { method: 'POST', body: JSON.stringify({ email, pw_hash: hashPassword(password), owner }) });
      if (!ur.ok) return fail(res, 409, '가입하지 못했어요. 이미 가입된 이메일인지 확인해 주세요');
      await db('profiles', { method: 'POST', body: JSON.stringify({ owner, display_name: name, payday: 25, payday_rule: 'before', settings: {}, setup_done: false, household: 'h-' + owner }) });
      return res.status(201).json({ ok: true, token: await issueToken(owner) });
    }
    if (req.method === 'POST' && action === 'login') {
      // 같은 이메일로 15분에 5번, 같은 곳(IP)에서 15분에 30번 틀리면 잠시 막아요
      const kE = 'login:' + email, kI = 'ip:' + clientIp(req);
      if (await tooMany(kE, 5, 15) || await tooMany(kI, 30, 15)) { await sleep(600); return fail(res, 429, '비밀번호를 여러 번 틀렸어요. 15분 뒤에 다시 시도하거나 비밀번호 찾기를 해 주세요'); }
      const u = EMAIL_RE.test(email) ? await findUser(email) : null;
      if (!u || !checkPassword(password, u.pw_hash)) { await Promise.all([failed(kE), failed(kI)]); await sleep(600); return fail(res, 401, '이메일 또는 비밀번호가 맞지 않아요'); }
      await passed(kE);
      return res.status(200).json({ ok: true, token: await issueToken(u.owner) });
    }

    if (action === 'kakao-callback') return kakaoCallback(req, res);
    if (action === 'google-callback') return socialCallback(req, res, GOOGLE);
    if (action === 'apple-callback') return appleCallback(req, res);
    if (req.method === 'GET' && action === 'config') {
      res.setHeader('Cache-Control', 'public, max-age=60');
      return res.status(200).json({ apple: appleReady(), google: googleReady(), pay: payConfig() });
    }
    if (req.method === 'POST' && action === 'pay-apple-notify') {
      try { return res.status(200).json(await appleNotify(body.signedPayload)); }
      catch (e) { console.error('apple notify', e.message); return fail(res, 400, e.message); }
    }
    if (req.method === 'POST' && action === 'apple-start') {
      if (!appleReady().web) return fail(res, 503, 'Apple 로그인 준비 중이에요');
      const mode = body.mode === 'link' ? 'link' : 'login';
      let owner = '-';
      if (mode === 'link') { if (!(await requireAuth(req, res))) return; owner = req.owner; }
      await db(`app_tokens?kind=eq.kstate&created_at=lt.${enc(new Date(Date.now() - 3600e3).toISOString())}`, { method: 'DELETE' }).catch(() => {});
      // 어디서 시작했는지 state 끝에 붙여 둬요 (카카오·애플이 그대로 돌려줌) → 끝 화면에서 맞는 '돌아가기' 버튼
      const from = /^(app|pwa|web)$/.test(body.from) ? body.from : 'web';
      const state = newToken() + '.' + from;
      const r = await db('app_tokens', { method: 'POST', body: JSON.stringify({ token_hash: hashToken(state), owner, kind: 'kstate', label: 'a' + mode }) });
      if (!r.ok) return fail(res, 500, '잠시 후 다시 시도해 주세요');
      const url = 'https://appleid.apple.com/auth/authorize?' + new URLSearchParams({ client_id: SERVICES_ID(), redirect_uri: appleRedirect(req), response_type: 'code id_token', response_mode: 'form_post', scope: 'name email', state, nonce: hashToken('apple-nonce:' + state) });
      return res.status(200).json({ ok: true, url, state });
    }
    if (req.method === 'POST' && action === 'apple-native') {
      if (!appleReady().native) return fail(res, 503, 'Apple 로그인 준비 중이에요');
      const mode = body.mode === 'link' ? 'link' : 'login';
      if (mode === 'link' && !(await requireAuth(req, res))) return;
      try {
        const a = await verifyIdToken(body.idToken, [BUNDLE_ID()]);
        const tk = body.code ? await exchangeCode(body.code, BUNDLE_ID()).catch(e => { console.error('apple code', e.message); return {}; }) : {};
        const r = await appleSignIn(a, { mode, owner: req.owner, name: nameOf(body.name), refresh: tk.refresh_token, clientId: BUNDLE_ID() });
        if (r.linked) return res.status(200).json({ ok: true, linked: true });
        return res.status(200).json({ ok: true, token: await issueToken(r.owner), isNew: r.isNew });
      } catch (e) { return fail(res, 400, e.message); }
    }
    if (req.method === 'POST' && (action === 'kakao-start' || action === 'google-start')) {
      const google = action === 'google-start';
      if (google ? !googleReady() : !process.env.KAKAO_REST_KEY) return fail(res, 503, `${google ? '구글' : '카카오'} 로그인 준비 중이에요`);
      const mode = body.mode === 'link' ? 'link' : 'login';
      let owner = '-';
      if (mode === 'link') { if (!(await requireAuth(req, res))) return; owner = req.owner; }
      // 오래된 진행 기록 정리
      await db(`app_tokens?kind=eq.kstate&created_at=lt.${enc(new Date(Date.now() - 3600e3).toISOString())}`, { method: 'DELETE' }).catch(() => {});
      // 어디서 시작했는지 state 끝에 붙여 둬요 (카카오·애플이 그대로 돌려줌) → 끝 화면에서 맞는 '돌아가기' 버튼
      const from = /^(app|pwa|web)$/.test(body.from) ? body.from : 'web';
      const state = newToken() + '.' + from;
      const r = await db('app_tokens', { method: 'POST', body: JSON.stringify({ token_hash: hashToken(state), owner, kind: 'kstate', label: mode }) });
      if (!r.ok) return fail(res, 500, '잠시 후 다시 시도해 주세요');
      const url = google
        ? 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: GENV('GOOGLE_CLIENT_ID'), redirect_uri: googleRedirect(req), response_type: 'code', scope: 'openid email profile', prompt: 'select_account', state })
        : 'https://kauth.kakao.com/oauth/authorize?' + new URLSearchParams({ client_id: process.env.KAKAO_REST_KEY, redirect_uri: kakaoRedirect(req), response_type: 'code', state });
      return res.status(200).json({ ok: true, url, state });
    }
    if (req.method === 'POST' && action === 'kakao-poll') {
      const st = await kakaoState(String(body.state || ''));
      if (!st) return fail(res, 400, '카카오 로그인 시간이 지났어요. 다시 시도해 주세요');
      const label = String(st.label || '');
      if (!label.startsWith('done:') && !label.startsWith('err:')) return res.status(200).json({ pending: true });
      await db(`app_tokens?token_hash=eq.${st.h}`, { method: 'DELETE' });   // 한 번만 쓸 수 있음
      if (label.startsWith('err:')) return fail(res, 400, label.slice(4));
      if (label === 'done:link') return res.status(200).json({ ok: true, linked: true });
      return res.status(200).json({ ok: true, token: await issueToken(st.owner), isNew: label === 'done:login:new' });
    }

    if (req.method === 'POST' && action === 'reset-request') {
      // 가입 여부를 알 수 없게 항상 같은 답. 메일 보내기 실패도 밖으로 드러내지 않음
      // 메일 폭탄 막기: 같은 이메일은 1시간에 3번, 같은 곳(IP)은 1시간에 10번까지
      const kR = 'reset:' + email, kRI = 'resetip:' + clientIp(req);
      if (await tooMany(kR, 3, 60) || await tooMany(kRI, 10, 60)) return res.status(200).json({ ok: true });
      await Promise.all([failed(kR), failed(kRI)]);
      const u = EMAIL_RE.test(email) ? await findUser(email) : null;
      if (u) {
        try { await sendReset(req, u.owner, u.email); } catch (e) { console.error('reset mail', e.message); }
      } else await sleep(600);
      return res.status(200).json({ ok: true });
    }
    if (req.method === 'POST' && action === 'reset') {
      const tok = String(body.token || '');
      if (password.length < 8) return fail(res, 400, '비밀번호는 8자 이상으로 해 주세요');
      const h = hashToken(tok);
      const tr = await db(`app_tokens?select=owner,kind,token_hash,created_at&token_hash=eq.${h}&limit=1`);
      const t = tr.ok ? (await tr.json())[0] : null;
      const fresh = t && t.token_hash === h && t.kind === 'reset' && Date.now() - new Date(t.created_at).getTime() < RESET_MIN * 60e3;
      if (!fresh) { await sleep(600); return fail(res, 400, '링크가 만료됐어요. 비밀번호 찾기를 다시 해 주세요'); }
      const ur = await db(`app_users?owner=eq.${enc(t.owner)}`, { method: 'PATCH', body: JSON.stringify({ pw_hash: hashPassword(password) }) });
      if (!ur.ok) return fail(res, 500, '비밀번호를 바꾸지 못했어요');
      // 재설정 링크와 다른 기기 로그인은 모두 끊음 (문자 키는 그대로)
      await db(`app_tokens?owner=eq.${enc(t.owner)}&kind=in.(reset,login)`, { method: 'DELETE' });
      return res.status(200).json({ ok: true, token: await issueToken(t.owner) });
    }

    // ── 로그인 필요 ──
    if (!(await requireAuth(req, res))) return;
    const me = req.owner;

    if (req.method === 'GET' && !action) {
      const ur = await db(`app_users?select=email&owner=eq.${enc(me)}&limit=1`);
      const u = ur.ok ? (await ur.json())[0] : null;
      const kr = await db(`app_tokens?select=label&owner=eq.${enc(me)}&kind=eq.kakao&limit=1`);
      const k = kr.ok ? (await kr.json())[0] : null;
      const ar = await db(`app_tokens?select=label&owner=eq.${enc(me)}&kind=eq.apple&limit=1`);
      const ap = ar.ok ? (await ar.json())[0] : null;
      const gr = await db(`app_tokens?select=label&owner=eq.${enc(me)}&kind=eq.google&limit=1`);
      const g = gr.ok ? (await gr.json())[0] : null;
      return res.status(200).json({ owner: me, email: u ? u.email : null, kakao: k ? (k.label || '카카오') : null, apple: ap ? (ap.label || 'Apple') : null, google: g ? (g.label || '구글') : null, payId: payAccount(me), payUuid: payUuid(me), legacy: isLegacyUser(me), admin: isAdmin(me), household: req.household, members: req.members });
    }
    if (action.startsWith('support')) return supportAction(req, res, action, body);
    if (action.startsWith('admin')) return adminAction(req, res, action, body, { sendReset });
    if (req.method !== 'POST') return fail(res, 405, '지원하지 않는 요청이에요');

    if (action === 'logout') {
      if (req.authKind === 'login') await db(`app_tokens?token_hash=eq.${hashToken(req.token)}`, { method: 'DELETE' });
      return res.status(200).json({ ok: true });
    }
    if (action === 'link') {
      if (!EMAIL_RE.test(email)) return fail(res, 400, '이메일 형식을 확인해 주세요');
      if (password.length < 8) return fail(res, 400, '비밀번호는 8자 이상으로 해 주세요');
      const mine = await db(`app_users?select=email&owner=eq.${enc(me)}&limit=1`).then(r => r.json());
      if (mine[0]) return fail(res, 409, `이미 ${mine[0].email} 로 로그인할 수 있어요`);
      if (await findUser(email)) return fail(res, 409, '다른 계정이 쓰는 이메일이에요');
      const ur = await db('app_users', { method: 'POST', body: JSON.stringify({ email, pw_hash: hashPassword(password), owner: me }) });
      if (!ur.ok) return fail(res, 500, '저장하지 못했어요');
      return res.status(201).json({ ok: true, email });
    }
    if (action === 'sms-status') {
      // 기기별 문자 기록 키가 살아 있는지 (값은 안 보내요). 아이폰 앱이 키를 잃었으면 앱이 알아서 다시 연결하는 데 써요
      const rows = await db(`app_tokens?select=label&owner=eq.${enc(me)}&kind=eq.sms`).then(r => r.json()).catch(() => []);
      const labels = [...new Set((Array.isArray(rows) ? rows : []).map(r => r.label))];
      return res.status(200).json({ ok: true, ios: labels.includes('아이폰 앱'), android: labels.includes('안드로이드'), shortcut: labels.includes('단축어') });
    }
    if (action === 'sms-token') {
      // 기기마다 키가 따로: 아이폰 단축어('단축어')와 안드로이드 연결 앱('안드로이드'). 같은 기기의 예전 키만 사용 중지
      // 아이폰 앱 키는 '아이폰 앱'으로 따로: 예전엔 주소 방식 단축어와 이름이 같아서, 한쪽을 새로 만들면 다른 쪽이 끊겼어요
      const dev = (req.body || {}).device, label = dev === 'android' ? '안드로이드' : dev === 'ios' ? '아이폰 앱' : '단축어';
      await db(`app_tokens?owner=eq.${enc(me)}&kind=eq.sms&label=eq.${enc(label)}`, { method: 'DELETE' });
      return res.status(201).json({ ok: true, token: await issueToken(me, 'sms', label) });
    }
    if (action === 'invite') {
      let household = req.household;
      if (!household) {
        household = 'h-' + me;
        await db(`profiles?owner=eq.${enc(me)}`, { method: 'PATCH', body: JSON.stringify({ household }) });
      }
      const code = randomBytes(5).toString('hex').toUpperCase().slice(0, 8);
      const expires_at = new Date(Date.now() + 3 * 86400e3).toISOString();
      const r = await db('app_invites', { method: 'POST', body: JSON.stringify({ code, household, created_by: me, expires_at }) });
      if (!r.ok) return fail(res, 500, '초대 코드를 만들지 못했어요');
      return res.status(201).json({ ok: true, code, expires_at });
    }
    if (action === 'join') {
      const code = String(body.code || '').trim().toUpperCase();
      // 코드 찍기 막기: 틀린 코드는 1시간에 10번까지
      if (await tooMany('join:' + me, 10, 60)) return fail(res, 429, '코드를 여러 번 틀렸어요. 1시간 뒤에 다시 해 주세요');
      const rows = await db(`app_invites?code=eq.${enc(code)}&limit=1`).then(r => r.json());
      const inv = rows && rows[0];
      if (!inv || inv.used_by || Date.parse(inv.expires_at) < Date.now()) { await failed('join:' + me); await sleep(600); return fail(res, 400, '코드가 맞지 않거나 만료됐어요'); }
      if (inv.created_by === me) return fail(res, 400, '내가 만든 코드예요. 함께 쓸 사람에게 보내 주세요');
      if (req.members.length > 1 && req.household !== inv.household) return fail(res, 409, '이미 다른 사람과 함께 쓰고 있어요. 먼저 그룹에서 나가 주세요');
      const mr = await db(`profiles?select=owner&household=eq.${enc(inv.household)}`).then(r => r.json());
      if (Array.isArray(mr) && mr.length >= 6) return fail(res, 409, '한 그룹은 6명까지예요');
      await db(`profiles?owner=eq.${enc(me)}`, { method: 'PATCH', body: JSON.stringify({ household: inv.household }) });
      await db(`app_invites?code=eq.${enc(code)}`, { method: 'PATCH', body: JSON.stringify({ used_by: me, used_at: new Date().toISOString() }) });
      return res.status(200).json({ ok: true });
    }
    if (action === 'kakao-unlink' || action === 'apple-unlink' || action === 'google-unlink') {
      const kind = action.split('-')[0], others = ['kakao', 'apple', 'google'].filter(k => k !== kind);
      const u = await db(`app_users?select=owner&owner=eq.${enc(me)}&limit=1`).then(r => r.json());
      const o = await db(`app_tokens?select=owner&owner=eq.${enc(me)}&kind=in.(${others.join(',')})&limit=1`).then(r => r.json());
      if (!u[0] && !o[0] && !isLegacyUser(me)) return fail(res, 400, `${{ kakao: '카카오', apple: 'Apple', google: '구글' }[kind]}로만 로그인하고 있어요. 다른 로그인 방법을 먼저 연결해 주세요`);
      if (kind === 'apple') { await appleRevokeFor(me); await db(`app_tokens?owner=eq.${enc(me)}&kind=in.(apple,aref)`, { method: 'DELETE' }); return res.status(200).json({ ok: true }); }
      await db(`app_tokens?owner=eq.${enc(me)}&kind=eq.${kind}`, { method: 'DELETE' });
      return res.status(200).json({ ok: true });
    }
    if (action === 'delete') {
      // 회원 탈퇴: 비밀번호 확인 후 내 데이터 전부 삭제. 예전 비밀번호(환경변수) 사용자는 실수 방지를 위해 막음
      if (req.authKind === 'legacy' || isLegacyUser(me)) return fail(res, 403, '이 계정은 앱에서 탈퇴할 수 없어요');
      const u = await db(`app_users?select=pw_hash&owner=eq.${enc(me)}&limit=1`).then(r => r.json());
      if (await tooMany('del:' + me, 5, 15)) return fail(res, 429, '비밀번호를 여러 번 틀렸어요. 15분 뒤에 다시 해 주세요');
      if (u[0]) { if (!checkPassword(password, u[0].pw_hash)) { await failed('del:' + me); await sleep(600); return fail(res, 401, '비밀번호가 맞지 않아요'); } }
      else {
        // 카카오·애플·구글로만 가입한 사람: 비밀번호 대신 '탈퇴' 입력으로 확인
        const kk = await db(`app_tokens?select=owner&owner=eq.${enc(me)}&kind=in.(kakao,apple,google)&limit=1`).then(r => r.json());
        if (!kk[0] || String(body.confirm || '').trim() !== '탈퇴') return fail(res, 401, "확인을 위해 '탈퇴'라고 입력해 주세요");
      }
      await appleRevokeFor(me);   // 애플 로그인을 썼다면 애플 쪽 연결도 해제 (App Store 심사 5.1.1)
      try { await deleteOwnerData(me); } catch (e) { return fail(res, 500, e.message); }
      return res.status(200).json({ ok: true });
    }
    if (action === 'pay-apple' || action === 'pay-google') {
      if (!payConfig().on) return fail(res, 403, '결제가 아직 열리지 않았어요');
      try {
        const out = action === 'pay-apple' ? await confirmApple(me, body.jws)
          : await confirmGoogle(me, String(body.product || ''), String(body.token || ''));
        return res.status(200).json(out);
      } catch (e) { return fail(res, e.status || 400, e.message); }
    }
    if (action === 'leave') {
      await db(`profiles?owner=eq.${enc(me)}`, { method: 'PATCH', body: JSON.stringify({ household: 'h-' + me }) });
      return res.status(200).json({ ok: true });
    }
    return fail(res, 400, '알 수 없는 요청이에요');
  } catch (e) {
    if (dbMissing(e.message)) return fail(res, 500, 'DB 준비가 안 됐어요. docs/supabase-accounts.sql 을 Supabase에서 실행해 주세요');
    return fail(res, 500, `서버 오류: ${e.message}`);
  }
}
