import { timingSafeEqual, createHash, randomBytes, scryptSync } from 'crypto';

// 인증
//  1) 기존 방식: 환경변수 비밀번호 (APP_TOKEN = 첫 사용자 APP_OWNER(기본 '규원'), APP_USERS = "이름:비밀번호,...")
//  2) 회원가입 계정: 로그인하면 기기마다 토큰 발급 (app_tokens 표에 해시만 저장). 단축어용 토큰(kind 'sms')은 문자 기록에만 쓰임
//  함께 쓰기: profiles.household 가 같은 사람끼리만 서로 데이터를 볼 수 있음 (초대 코드로 연결)
// 파일명이 _ 로 시작하므로 Vercel 은 이 파일을 API 엔드포인트로 노출하지 않습니다.
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
export const dbHeaders = () => ({ apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation' });
export const DB = () => `${SUPABASE_URL}/rest/v1`;
const enc = encodeURIComponent;

function users() {
  const list = [];
  if (process.env.APP_TOKEN) list.push([process.env.APP_OWNER || '규원', process.env.APP_TOKEN]);
  String(process.env.APP_USERS || '').split(',').map(s => s.trim()).filter(Boolean).forEach(pair => {
    const i = pair.indexOf(':');
    if (i > 0) list.push([pair.slice(0, i).trim(), pair.slice(i + 1).trim()]);
  });
  return list;
}
const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

// 첫 번째 사용자(APP_TOKEN 주인)는 같은 그룹 사람 대신 내역을 고칠 수 있어요 (캡처 정리 등)
export const primaryOwner = () => (process.env.APP_TOKEN ? (process.env.APP_OWNER || '규원') : null);
export const isLegacyUser = name => users().some(([n]) => n === name);

// ── 비밀번호·토큰 ──
export const hashToken = t => createHash('sha256').update(String(t)).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');
export function hashPassword(pw) {
  const salt = randomBytes(16).toString('hex');
  return `scrypt$${salt}$${scryptSync(String(pw), salt, 64).toString('hex')}`;
}
export function checkPassword(pw, stored) {
  const [alg, salt, hex] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !salt || !hex) return false;
  return same(scryptSync(String(pw), salt, 64).toString('hex'), hex);
}

export function ownerFor(token) {
  const hit = users().find(([, t]) => t && same(String(token || ''), t));
  return hit ? hit[0] : null;
}

// 같은 그룹(household) 사람 목록. DB 준비 전이면 기존 방식(환경변수 사용자끼리 한 그룹)
async function householdOf(owner) {
  try {
    const r = await fetch(`${DB()}/profiles?select=owner,household&owner=eq.${enc(owner)}&limit=1`, { headers: dbHeaders() });
    const rows = await r.json();
    if (!r.ok) throw new Error('no household column');
    const h = Array.isArray(rows) && rows[0] && rows[0].household;
    if (!h) return { household: null, members: isLegacyUser(owner) ? users().map(([n]) => n) : [owner] };
    const mr = await fetch(`${DB()}/profiles?select=owner&household=eq.${enc(h)}`, { headers: dbHeaders() });
    const members = (await mr.json()).map(x => x.owner);
    return { household: h, members: members.includes(owner) ? members : [owner, ...members] };
  } catch (e) {
    return { household: null, members: isLegacyUser(owner) ? users().map(([n]) => n) : [owner] };
  }
}

async function ownerFromDbToken(token) {
  if (!token || !SUPABASE_URL) return null;
  try {
    const h = hashToken(token);
    const r = await fetch(`${DB()}/app_tokens?select=owner,kind,token_hash&token_hash=eq.${h}&limit=1`, { headers: dbHeaders() });
    const rows = await r.json();
    if (!r.ok) return { down: true };   // DB 오류: 토큰이 틀린 게 아니에요 (로그아웃시키지 않게)
    if (!Array.isArray(rows) || !rows[0] || rows[0].token_hash !== h) return null;   // 돌아온 행이 정말 이 토큰인지 한 번 더 확인
    fetch(`${DB()}/app_tokens?token_hash=eq.${h}`, { method: 'PATCH', headers: dbHeaders(), body: JSON.stringify({ last_used_at: new Date().toISOString() }) }).catch(() => {});
    return rows[0];
  } catch (e) { return { down: true }; }
}

// 통과하면 req.owner(내 이름), req.members(같은 그룹), req.household 를 넣고 true
//  opts.sms: 단축어용 토큰도 허용 (문자 기록 엔드포인트만)
export async function requireAuth(req, res, opts = {}) {
  let token = String(req.headers['x-app-token'] || '');
  // 아이폰 단축어: 주소 뒤 ?k=문자키 로도 받음 (헤더 설정 없이 주소 하나만 붙여 넣으면 되게). 문자 키만 허용
  const viaQuery = !token && opts.sms && req.query && typeof req.query.k === 'string';
  if (viaQuery) token = req.query.k;
  let owner = viaQuery ? null : ownerFor(token), kind = 'legacy';
  if (!owner) {
    const t = await ownerFromDbToken(token);
    // DB가 잠깐 안 될 때는 401(로그아웃) 대신 503 (앱이 로그인 정보를 지우지 않아요)
    if (t && t.down) { res.status(503).json({ error: 'unavailable', message: '잠시 연결이 불안정해요. 조금 뒤에 다시 시도해 주세요' }); return false; }
    // 로그인 토큰(login)과, 문자 기록에서만 문자 키(sms)를 받음. 재설정 링크·카카오 연결 기록 등 다른 종류로는 로그인할 수 없음
    const ok = t && (viaQuery ? t.kind === 'sms' : (t.kind === 'login' || (t.kind === 'sms' && opts.sms)));
    if (ok) { owner = t.owner; kind = t.kind; }
  }
  if (!owner) {
    res.status(401).json({ error: 'unauthorized', message: '로그인이 필요해요 (단축어라면 x-app-token 값 확인)' });
    return false;
  }
  req.owner = owner; req.authKind = kind; req.token = token;
  const h = await householdOf(owner);
  req.household = h.household; req.members = h.members;
  return true;
}

// ── 시도 횟수 제한 ──
//  실패할 때마다 app_tokens 에 kind 'rl', label 키(해시) 로 한 줄. 정한 시간 안에 max 번 넘게 실패하면 막아요
//  키 예: 'login:'+해시(이메일), 'ip:'+해시(IP), 'join:'+회원
const rlKey = k => 'rl:' + hashToken('rl:' + k).slice(0, 40);
export async function tooMany(key, max, minutes) {
  if (!SUPABASE_URL) return false;
  try {
    const since = new Date(Date.now() - minutes * 60e3).toISOString();
    const r = await fetch(`${DB()}/app_tokens?select=token_hash&kind=eq.rl&label=eq.${rlKey(key)}&created_at=gt.${encodeURIComponent(since)}&limit=${max}`, { headers: dbHeaders() });
    const rows = await r.json();
    return r.ok && Array.isArray(rows) && rows.length >= max;
  } catch (e) { return false; }
}
export async function failed(key) {
  if (!SUPABASE_URL) return;
  try {
    await fetch(`${DB()}/app_tokens`, { method: 'POST', headers: dbHeaders(), body: JSON.stringify({ token_hash: 'rl:' + newToken(), owner: '-', kind: 'rl', label: rlKey(key) }) });
    if (Math.random() < 0.05) await fetch(`${DB()}/app_tokens?kind=eq.rl&created_at=lt.${encodeURIComponent(new Date(Date.now() - 86400e3).toISOString())}`, { method: 'DELETE', headers: dbHeaders() });
  } catch (e) { /* 기록 실패해도 요청은 그대로 */ }
}
export async function passed(key) {
  if (!SUPABASE_URL) return;
  await fetch(`${DB()}/app_tokens?kind=eq.rl&label=eq.${rlKey(key)}`, { method: 'DELETE', headers: dbHeaders() }).catch(() => {});
}
export const clientIp = req => String(req.headers['x-real-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0] || '').trim() || '-';

export const canSee = (req, owner) => owner === req.owner || (req.members || []).includes(owner);

// ?as=이름 : 첫 번째 사용자만, 같은 그룹 사람 데이터를 대신 고칠 수 있음. 아니면 403 을 보내고 null
export function actAs(req, res) {
  const as = (req.query || {}).as;
  if (!as || as === req.owner) return req.owner;
  if (req.owner !== primaryOwner() || !canSee(req, as)) { res.status(403).json({ error: 'forbidden', message: '다른 사람 이름으로는 고칠 수 없어요' }); return null; }
  return as;
}
