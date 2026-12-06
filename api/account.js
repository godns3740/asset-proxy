import { randomBytes } from 'crypto';
import nodemailer from 'nodemailer';
import { requireAuth, dbHeaders, DB, hashToken, newToken, hashPassword, checkPassword } from './_auth.js';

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
// POST /api/account?action=delete  { password }         회원 탈퇴: 내 데이터 전부 삭제 (예전 비밀번호 사용자는 불가)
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
// 비밀번호 재설정 메일 (네이버 메일로 보냄: NAVER_SMTP_USER / NAVER_SMTP_PASS)
const RESET_MIN = 60;
async function sendResetMail(to, link) {
  const user = process.env.NAVER_SMTP_USER, pass = process.env.NAVER_SMTP_PASS;
  if (!user || !pass) throw new Error('메일 설정이 없어요');
  const from = user.includes('@') ? user : `${user}@naver.com`;
  const t = nodemailer.createTransport({ host: 'smtp.naver.com', port: 465, secure: true, auth: { user: from.split('@')[0], pass } });
  await t.sendMail({
    from: `가계부 <${from}>`, to, subject: '[가계부] 비밀번호 다시 정하기',
    text: `아래 링크를 눌러 새 비밀번호를 정해 주세요. 링크는 ${RESET_MIN}분 동안 한 번만 쓸 수 있어요.\n\n${link}\n\n직접 요청하지 않았다면 이 메일은 무시해 주세요. 비밀번호는 바뀌지 않아요.`,
    html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#191f28">
      <h2 style="font-size:20px;margin:0 0 12px">비밀번호 다시 정하기</h2>
      <p style="font-size:15px;line-height:1.6;color:#4e5968">아래 버튼을 눌러 새 비밀번호를 정해 주세요. 링크는 ${RESET_MIN}분 동안 한 번만 쓸 수 있어요.</p>
      <p style="margin:24px 0"><a href="${link}" style="display:inline-block;background:#3182f6;color:#fff;text-decoration:none;padding:14px 22px;border-radius:12px;font-weight:600">새 비밀번호 정하기</a></p>
      <p style="font-size:13px;line-height:1.6;color:#8b95a1">직접 요청하지 않았다면 이 메일은 무시해 주세요. 비밀번호는 바뀌지 않아요.</p></div>`,
  });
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
      const u = EMAIL_RE.test(email) ? await findUser(email) : null;
      if (!u || !checkPassword(password, u.pw_hash)) { await sleep(600); return fail(res, 401, '이메일 또는 비밀번호가 맞지 않아요'); }
      return res.status(200).json({ ok: true, token: await issueToken(u.owner) });
    }

    if (req.method === 'POST' && action === 'reset-request') {
      // 가입 여부를 알 수 없게 항상 같은 답. 메일 보내기 실패도 밖으로 드러내지 않음
      const u = EMAIL_RE.test(email) ? await findUser(email) : null;
      if (u) {
        try {
          await db(`app_tokens?owner=eq.${enc(u.owner)}&kind=eq.reset`, { method: 'DELETE' });
          const tok = await issueToken(u.owner, 'reset', '비밀번호 재설정');
          const origin = `https://${req.headers['x-forwarded-host'] || req.headers.host}`;
          await sendResetMail(u.email, `${origin}/#reset=${tok}`);
        } catch (e) { console.error('reset mail', e.message); }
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

    if (req.method === 'GET') {
      const ur = await db(`app_users?select=email&owner=eq.${enc(me)}&limit=1`);
      const u = ur.ok ? (await ur.json())[0] : null;
      return res.status(200).json({ owner: me, email: u ? u.email : null, legacy: req.authKind === 'legacy', household: req.household, members: req.members });
    }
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
    if (action === 'sms-token') {
      // 기기마다 키가 따로: 아이폰 단축어('단축어')와 안드로이드 연결 앱('안드로이드'). 같은 기기의 예전 키만 사용 중지
      const label = (req.body || {}).device === 'android' ? '안드로이드' : '단축어';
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
      const rows = await db(`app_invites?code=eq.${enc(code)}&limit=1`).then(r => r.json());
      const inv = rows && rows[0];
      if (!inv || inv.used_by || Date.parse(inv.expires_at) < Date.now()) { await sleep(600); return fail(res, 400, '코드가 맞지 않거나 만료됐어요'); }
      if (inv.created_by === me) return fail(res, 400, '내가 만든 코드예요. 함께 쓸 사람에게 보내 주세요');
      if (req.members.length > 1 && req.household !== inv.household) return fail(res, 409, '이미 다른 사람과 함께 쓰고 있어요. 먼저 그룹에서 나가 주세요');
      const mr = await db(`profiles?select=owner&household=eq.${enc(inv.household)}`).then(r => r.json());
      if (Array.isArray(mr) && mr.length >= 6) return fail(res, 409, '한 그룹은 6명까지예요');
      await db(`profiles?owner=eq.${enc(me)}`, { method: 'PATCH', body: JSON.stringify({ household: inv.household }) });
      await db(`app_invites?code=eq.${enc(code)}`, { method: 'PATCH', body: JSON.stringify({ used_by: me, used_at: new Date().toISOString() }) });
      return res.status(200).json({ ok: true });
    }
    if (action === 'delete') {
      // 회원 탈퇴: 비밀번호 확인 후 내 데이터 전부 삭제. 예전 비밀번호(환경변수) 사용자는 실수 방지를 위해 막음
      if (req.authKind === 'legacy') return fail(res, 403, '이 계정은 앱에서 탈퇴할 수 없어요');
      const u = await db(`app_users?select=pw_hash&owner=eq.${enc(me)}&limit=1`).then(r => r.json());
      if (!u[0] || !checkPassword(password, u[0].pw_hash)) { await sleep(600); return fail(res, 401, '비밀번호가 맞지 않아요'); }
      for (const t of ['transactions', 'fixed_expenses', 'categories', 'assets', 'app_tokens', 'profiles', 'app_users']) {
        const r = await db(`${t}?owner=eq.${enc(me)}`, { method: 'DELETE' });
        if (!r.ok) return fail(res, 500, `일부만 지워졌어요 (${t}). 다시 시도해 주세요`);
      }
      await db(`app_invites?created_by=eq.${enc(me)}`, { method: 'DELETE' });
      return res.status(200).json({ ok: true });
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
