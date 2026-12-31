import { weekOf } from './_ai.js';
import { randomBytes } from 'crypto';
import { dbHeaders, DB, isLegacyUser, primaryOwner, hashPassword } from './_auth.js';
import { sendMail } from './_mail.js';

// 문의하기 · 기록 못 한 알림 · 운영자 화면 (api/account.js 의 action 으로 연결)
// 표: app_feedback (docs/supabase-admin.sql). 표가 없으면 ready:false 로 알려 주고 나머지 기능은 그대로 동작
//
// 사용자 (로그인 필요)
//  GET  ?action=support                       → { ready, asks:[…], missed:[…] }  (답변을 봤다고 표시)
//  POST ?action=support-ask   { body }         문의 보내기 (운영자 메일로도 알림)
//  POST ?action=support-share { id }           기록 못 한 알림을 운영자에게 알려주기
//  POST ?action=support-del   { id }           기록 못 한 알림 지우기
// 운영자 (ADMIN_OWNERS 환경변수, 없으면 첫 사용자 APP_OWNER)
//  GET  ?action=admin                          → { ready, users, tickets, missed }
//  GET  ?action=admin-user&owner=              → 회원 상세 (기기·로그인 방법·문의. 거래 내용은 보여 주지 않음)
//  POST ?action=admin-reply  { id, reply }     답변 (사용자 앱에 표시, 이메일이 있으면 메일도)
//  POST ?action=admin-ticket { id, status }    처리 완료/다시 열기,  { id, remove:true } 지우기
//  POST ?action=admin-logout { owner }         모든 기기에서 로그아웃 (자동 기록 키는 그대로)
//  POST ?action=admin-reset  { owner }         비밀번호 재설정 메일 보내기
//  POST ?action=admin-delete { owner, confirm } 회원 삭제 (confirm 에 회원 이름을 그대로)
//  POST ?action=admin-review { email }         앱 심사용 계정 만들기 (예시 내역 포함, 처음 설정 끝난 상태)
//                                              이미 심사용 계정이면 비밀번호만 새로. 비밀번호는 응답으로 한 번만 보여 줌

const enc = encodeURIComponent;
const db = (path, opts = {}) => fetch(`${DB()}/${path}`, { ...opts, headers: { ...dbHeaders(), ...(opts.headers || {}) } });
const fail = (res, status, message) => res.status(status).json({ error: message, message });
const MISSED_DAYS = 14, MISSED_MAX = 50, ASK_PER_DAY = 10;
const tableMissing = msg => /does not exist|relation|Could not find the table|schema cache/.test(String(msg));

export function adminOwners() {
  const list = String(process.env.ADMIN_OWNERS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!list.length && primaryOwner()) list.push(primaryOwner());
  return list;
}
export const isAdmin = owner => !!owner && adminOwners().includes(owner);

// ── 알림 글자 가리기: 계좌·카드·전화번호 같은 긴 숫자와 내 이름. 금액(…원)·날짜·시각은 그대로 (형식을 알아보려면 필요)
export function maskText(text, ownerName = '') {
  let t = String(text || '').slice(0, 1500);
  if (ownerName && ownerName.length >= 2) t = t.split(ownerName).join('○'.repeat(ownerName.length));
  t = t.replace(/(?<![\d,.])\d[\d\-*]{3,}\d(?![\d,.])/g, (m, at, all) => {
    if (/^\s*원/.test(all.slice(at + m.length))) return m;              // 금액
    if (/^\d{4}[-.]\d{2}[-.]\d{2}$/.test(m)) return m;                    // 날짜
    if ((m.match(/\d/g) || []).length < 6) return m;                      // 짧은 숫자 (카드 끝 4자리 등)
    return m.replace(/\d/g, '*');
  });
  return t;
}

// 겹친 내역 찾기 (앱의 '겹친 내역 정리'와 같은 규칙): 같은 날·종류·금액·가게·카드, 알림으로 들어온 것만.
// 3분 안이거나 둘 다 앱 알림이면 겹친 것 → 가장 먼저 들어온 하나만 남김
async function dupScan(owner) {
  const since = new Date(Date.now() - 60 * 86400e3).toISOString().slice(0, 10);
  const txs = await allRows(`transactions?select=id,date,type,amount,memo,card,via,source,subcategory&owner=eq.${enc(owner)}&date=gte.${since}&order=id.asc`);
  const name = m => String(m || '').split(' · ')[0].replace(/[\s()]/g, '').toLowerCase();
  const g = {}, extra = new Set();
  txs.forEach(t => { const k = [t.date, t.type, t.amount, name(t.memo)].join('|'); (g[k] = g[k] || []).push(t); });
  const mins = t => { const x = /(?:^|·\s*)(\d{1,2}):(\d{2})\s*$/.exec(String(t.memo || '')); return x ? +x[1] * 60 + +x[2] : null; };
  Object.values(g).forEach(l => {
    const byCard = {};
    l.filter(t => (t.via || t.source) && !String(t.subcategory || '').startsWith('정산')).forEach(t => { (byCard[t.card || ''] = byCard[t.card || ''] || []).push(t); });
    Object.values(byCard).forEach(list => {
      if (list.length < 2) return;
      const timed = list.filter(t => mins(t) != null).sort((a, b) => mins(a) - mins(b) || a.id - b.id), untimed = list.filter(t => mins(t) == null);
      let keep = null;
      for (const t of timed) { if (keep && (mins(t) - mins(keep) <= 3 || (t.via === 'push' && keep.via === 'push'))) extra.add(t.id); else keep = t; }
      untimed.forEach((t, k) => { if (timed.length || k > 0) extra.add(t.id); });
    });
  });
  return { since, txs, g, extra };
}
async function rows(path) {
  const r = await db(path);
  const d = await r.json().catch(() => null);
  if (!r.ok) { const e = new Error((d && d.message) || `HTTP ${r.status}`); e.status = r.status; throw e; }
  return Array.isArray(d) ? d : [];
}
// PostgREST 는 한 번에 최대 1000줄이라 나눠서 모두 받음
async function allRows(path, page = 1000) {
  const out = [];
  for (let off = 0; off < 100000; off += page) {
    const part = await rows(`${path}&limit=${page}&offset=${off}`);
    out.push(...part);
    if (part.length < page) break;
  }
  return out;
}

// 자동 기록에 실패한 알림을 남김 (14일 지나면 지워짐, 사람마다 최대 50개). 실패해도 조용히
export async function recordMissed(owner, text, meta = {}, ownerName = '', opts = {}) {
  try {
    const since = new Date(Date.now() - MISSED_DAYS * 86400e3).toISOString();
    await db(`app_feedback?owner=eq.${enc(owner)}&kind=eq.missed&shared=eq.false&created_at=lt.${since}`, { method: 'DELETE' });
    const body = maskText(text, ownerName);
    // 같은 글자가 이미 있으면 다시 넣지 않음 (같은 알림이 두 번 오는 경우)
    const dup = await rows(`app_feedback?select=id&owner=eq.${enc(owner)}&kind=eq.missed&body=eq.${enc(body)}&limit=1`);
    if (dup[0]) { if (opts.shared) await db(`app_feedback?id=eq.${dup[0].id}`, { method: 'PATCH', body: JSON.stringify({ shared: true, status: 'open' }) }); return; }
    const old = await rows(`app_feedback?select=id&owner=eq.${enc(owner)}&kind=eq.missed&shared=eq.false&order=created_at.desc&offset=${MISSED_MAX - 1}`);
    if (old.length) await db(`app_feedback?id=in.(${old.map(o => o.id).join(',')})`, { method: 'DELETE' });
    await db('app_feedback', { method: 'POST', body: JSON.stringify({ owner, kind: 'missed', body, meta, ...(opts.shared ? { shared: true, status: 'open' } : {}) }) });
  } catch (e) { /* 표가 없거나 DB 오류: 기록 실패 응답은 그대로 */ }
}

// 회원 데이터 전부 삭제 (탈퇴·운영자 삭제 공통)
export async function deleteOwnerData(owner) {
  for (const t of ['transactions', 'fixed_expenses', 'categories', 'assets', 'app_tokens', 'profiles', 'app_users']) {
    const r = await db(`${t}?owner=eq.${enc(owner)}`, { method: 'DELETE' });
    if (!r.ok) throw new Error(`일부만 지워졌어요 (${t}). 다시 시도해 주세요`);
  }
  await db(`app_invites?created_by=eq.${enc(owner)}`, { method: 'DELETE' });
  await db(`app_feedback?owner=eq.${enc(owner)}`, { method: 'DELETE' }).catch(() => {});
}

const supportTo = () => process.env.SUPPORT_EMAIL || process.env.MAIL_USER || process.env.NAVER_SMTP_USER || '';
const escHtml = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ── 사용자 ──
export async function supportAction(req, res, action, body) {
  const me = req.owner;
  try {
    if (action === 'support') {
      const list = await rows(`app_feedback?select=id,kind,body,meta,shared,status,reply,seen,created_at,replied_at&owner=eq.${enc(me)}&order=created_at.desc&limit=100`);
      if (list.some(x => x.kind === 'ask' && x.seen === false)) await db(`app_feedback?owner=eq.${enc(me)}&kind=eq.ask&seen=eq.false`, { method: 'PATCH', body: JSON.stringify({ seen: true }) });
      const since = Date.now() - MISSED_DAYS * 86400e3;
      return res.status(200).json({
        ready: true,
        unread: list.filter(x => x.kind === 'ask' && x.seen === false).length,
        asks: list.filter(x => x.kind === 'ask'),
        missed: list.filter(x => x.kind === 'missed' && (x.shared || new Date(x.created_at).getTime() > since)),
      });
    }
    if (req.method !== 'POST') return fail(res, 405, '지원하지 않는 요청이에요');
    if (action === 'support-ask') {
      const text = String(body.body || '').trim();
      if (text.length < 2) return fail(res, 400, '내용을 적어 주세요');
      if (text.length > 2000) return fail(res, 400, '2000자 안으로 적어 주세요');
      const day = new Date(Date.now() - 86400e3).toISOString();
      const recent = await rows(`app_feedback?select=id&owner=eq.${enc(me)}&kind=eq.ask&created_at=gt.${day}`);
      if (recent.length >= ASK_PER_DAY) return fail(res, 429, '오늘은 문의를 많이 보냈어요. 내일 다시 보내 주세요');
      const meta = { ua: String(req.headers['user-agent'] || '').slice(0, 160) };
      const r = await db('app_feedback', { method: 'POST', body: JSON.stringify({ owner: me, kind: 'ask', body: text, meta }) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || '저장 실패');
      const to = supportTo();
      if (to) await sendMail({ to, subject: `[머니머니 문의] ${me}`, text: `${me} 님의 문의\n\n${text}\n\n운영자 화면에서 답변할 수 있어요: https://${req.headers['x-forwarded-host'] || req.headers.host}/admin.html` }).catch(e => console.error('ask mail', e.message));
      return res.status(201).json({ ok: true });
    }
    if (action === 'support-share' || action === 'support-del') {
      const id = parseInt(body.id, 10);
      if (!id) return fail(res, 400, '항목을 찾을 수 없어요');
      const path = `app_feedback?id=eq.${id}&owner=eq.${enc(me)}&kind=eq.missed`;
      const r = action === 'support-del' ? await db(path, { method: 'DELETE' }) : await db(path, { method: 'PATCH', body: JSON.stringify({ shared: true, status: 'open' }) });
      if (!r.ok) throw new Error('처리하지 못했어요');
      return res.status(200).json({ ok: true });
    }
    return fail(res, 400, '알 수 없는 요청이에요');
  } catch (e) {
    if (tableMissing(e.message)) return action === 'support' ? res.status(200).json({ ready: false, asks: [], missed: [], unread: 0 }) : fail(res, 503, '문의하기 준비 중이에요. 잠시 뒤에 다시 해 주세요');
    return fail(res, 500, `서버 오류: ${e.message}`);
  }
}

// ── 운영자 ──
export async function adminAction(req, res, action, body, helpers) {
  if (!isAdmin(req.owner) || req.authKind === 'sms') return fail(res, 403, '운영자만 볼 수 있어요');
  const q = req.query || {};
  try {
    if (action === 'admin') {
      const [profiles, users, tokens, stats, fb] = await Promise.all([
        allRows('profiles?select=owner,display_name,created_at,setup_done,household,sms_ok:settings->>smsOk&order=owner.asc'),
        allRows('app_users?select=owner,email,created_at&order=owner.asc'),
        allRows('app_tokens?select=owner,kind,label,created_at,last_used_at&kind=in.(login,sms,kakao)&order=owner.asc'),
        allRows('admin_tx_stats?select=owner,tx_count,last_date&order=owner.asc').catch(() => null),
        allRows(`app_feedback?select=id,owner,kind,body,meta,shared,status,reply,created_at,replied_at&order=created_at.desc`).catch(e => (tableMissing(e.message) ? null : Promise.reject(e))),
      ]);
      const byOwner = new Map();
      const get = o => { if (!byOwner.has(o)) byOwner.set(o, { owner: o, name: o, joined: null, setup: false, household: null, email: null, kakao: null, legacy: isLegacyUser(o), lastSeen: null, devices: 0, auto: null, autoLast: null, tx: null, lastTx: null, asks: 0, openAsks: 0, missed: 0 }); return byOwner.get(o); };
      const later = (a, b) => (!a ? b : !b ? a : a > b ? a : b);
      for (const p of profiles) Object.assign(get(p.owner), { name: p.display_name || p.owner, joined: p.created_at || null, setup: !!p.setup_done, household: p.household || null, smsOk: p.sms_ok || null });
      for (const u of users) Object.assign(get(u.owner), { email: u.email, joined: get(u.owner).joined || u.created_at });
      for (const t of tokens) {
        const u = get(t.owner), seen = t.last_used_at || t.created_at;
        if (t.kind === 'kakao') { u.kakao = t.label || '카카오'; continue; }
        if (t.kind === 'login') { u.devices++; u.lastSeen = later(u.lastSeen, seen); }
        if (t.kind === 'sms' && t.last_used_at) {
          u.lastSeen = later(u.lastSeen, t.last_used_at);
          if (later(u.autoLast, t.last_used_at) === t.last_used_at) { u.autoLast = t.last_used_at; u.auto = t.label === '안드로이드' ? '안드로이드' : '아이폰 단축어'; }
        }
      }
      for (const s of stats || []) Object.assign(get(s.owner), { tx: s.tx_count, lastTx: s.last_date });
      const missedStats = {};
      for (const f of fb || []) {
        const u = byOwner.get(f.owner); if (!u) continue;
        if (f.kind === 'ask') { u.asks++; if (f.status === 'open') u.openAsks++; }
        if (f.kind === 'missed') {
          u.missed++;
          const app = (f.meta && (f.meta.app || f.meta.source)) || '알 수 없음';
          missedStats[app] = (missedStats[app] || 0) + 1;
        }
      }
      // 운영자는 문의 전부와, 사용자가 '알려주기'를 누른 알림만 내용까지 봄 (나머지는 앱 이름별 개수만)
      const tickets = (fb || []).filter(f => f.kind === 'ask' || f.shared).map(f => ({ ...f, name: (byOwner.get(f.owner) || {}).name || f.owner }));
      return res.status(200).json({ ready: fb !== null, statsReady: stats !== null, now: new Date().toISOString(), users: [...byOwner.values()], tickets, missed: missedStats });
    }
    if (action === 'admin-review') return reviewAccount(res, body);
    if (action === 'admin-user') {
      const owner = String(q.owner || '');
      const [p, u, toks, st, scans, fb] = await Promise.all([
        rows(`profiles?select=owner,display_name,owner_name,payday,payday_rule,setup_done,household,created_at,settings&owner=eq.${enc(owner)}&limit=1`),
        rows(`app_users?select=email,created_at&owner=eq.${enc(owner)}&limit=1`),
        rows(`app_tokens?select=kind,label,created_at,last_used_at&owner=eq.${enc(owner)}&kind=in.(login,sms,kakao)&order=created_at.desc`),
        rows(`admin_tx_stats?select=tx_count,last_date&owner=eq.${enc(owner)}`).catch(() => []),
        allRows(`transactions?select=id&owner=eq.${enc(owner)}&via=eq.scan&order=id.asc`).catch(() => []),
        rows(`app_feedback?select=id,kind,body,meta,shared,status,reply,created_at,replied_at&owner=eq.${enc(owner)}&or=(kind.eq.ask,shared.eq.true)&order=created_at.desc&limit=50`).catch(() => []),
      ]);
      if (!p[0] && !u[0] && !toks.length) return fail(res, 404, '회원을 찾을 수 없어요');
      const pr = p[0] || {}, s = pr.settings || {};
      const members = pr.household ? (await rows(`profiles?select=owner,display_name&household=eq.${enc(pr.household)}`)).filter(m => m.owner !== owner) : [];
      // 설정은 켜짐/꺼짐만 (금액·계좌 같은 내용은 보내지 않음)
      const setup = { payday: pr.payday || null, paydayRule: pr.payday_rule || null, setupDone: !!pr.setup_done, smsOk: s.smsOk || null,
        cardBills: (s.cardBills || []).length, salaryNames: (s.salaryNames || []).length, fixedAliases: Object.keys(s.fixedAliases || {}).length, plan: s.plan || null };
      return res.status(200).json({
        owner, name: pr.display_name || owner, joined: pr.created_at || (u[0] && u[0].created_at) || null,
        email: u[0] ? u[0].email : null, kakao: (toks.find(t => t.kind === 'kakao') || {}).label || null, legacy: isLegacyUser(owner), admin: isAdmin(owner),
        devices: toks.filter(t => t.kind !== 'kakao'), members, setup, tx: st[0] ? st[0].tx_count : null, scanTx: scans.length, lastTx: st[0] ? st[0].last_date : null, feedback: fb,
      });
    }
    // 겹친 것 같은 내역 점검: 같은 날·종류·금액·가게로 2번 이상 들어온 묶음의 '들어온 시각·경로'만 (가게 이름·금액은 보내지 않음)
    if (action === 'admin-dups') {
      const owner = String(q.owner || '');
      const { since, txs, g, extra } = await dupScan(owner);
      const time = m => { const x = /(?:^|·\s*)(\d{1,2}):(\d{2})\s*$/.exec(String(m || '')); return x ? `${x[1].padStart(2, '0')}:${x[2]}` : null; };
      const groups = Object.values(g).filter(l => l.length > 1).map(l => {
        const ts = l.map(t => time(t.memo)), mins = ts.map(x => x ? +x.slice(0, 2) * 60 + +x.slice(3) : null).filter(x => x != null).sort((a, b) => a - b);
        return { date: l[0].date, type: l[0].type, count: l.length, times: ts.map(x => x || '시각 없음'),
          via: l.map(t => t.via || '직접'), source: [...new Set(l.map(t => t.source || '-'))], sameCard: new Set(l.map(t => t.card || '')).size === 1,
          spreadMin: mins.length > 1 ? mins[mins.length - 1] - mins[0] : null, remove: l.filter(t => extra.has(t.id)).length };
      }).sort((a, b) => b.date.localeCompare(a.date));
      return res.status(200).json({ owner, since, total: txs.length, groups, removable: extra.size });
    }
    if (req.method !== 'POST') return fail(res, 405, '지원하지 않는 요청이에요');
    if (action === 'admin-reply') {
      const id = parseInt(body.id, 10), reply = String(body.reply || '').trim();
      if (!id || !reply) return fail(res, 400, '답변을 적어 주세요');
      const t = (await rows(`app_feedback?select=id,owner,body&id=eq.${id}&limit=1`))[0];
      if (!t) return fail(res, 404, '문의를 찾을 수 없어요');
      await db(`app_feedback?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ reply: reply.slice(0, 4000), status: 'done', seen: false, replied_at: new Date().toISOString() }) });
      const u = (await rows(`app_users?select=email&owner=eq.${enc(t.owner)}&limit=1`))[0];
      let mailed = false;
      if (u && u.email) {
        try {
          await sendMail({ to: u.email, subject: '[머니머니] 문의에 답변했어요',
            text: `보내 주신 문의\n${t.body || ''}\n\n답변\n${reply}\n\n앱의 더보기 → 문의하기에서도 볼 수 있어요.`,
            html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#191f28;line-height:1.6"><h2 style="font-size:20px;margin:0 0 16px">문의에 답변했어요</h2><div style="background:#f2f4f6;border-radius:12px;padding:14px 16px;color:#4e5968;font-size:14px;white-space:pre-wrap">${escHtml(t.body || '')}</div><div style="font-size:15px;margin:18px 0;white-space:pre-wrap">${escHtml(reply)}</div><p style="font-size:13px;color:#8b95a1">앱의 더보기 → 문의하기에서도 볼 수 있어요.</p></div>` });
          mailed = true;
        } catch (e) { console.error('reply mail', e.message); }
      }
      return res.status(200).json({ ok: true, mailed });
    }
    if (action === 'admin-ticket') {
      const id = parseInt(body.id, 10);
      if (!id) return fail(res, 400, '항목을 찾을 수 없어요');
      if (body.remove) await db(`app_feedback?id=eq.${id}`, { method: 'DELETE' });
      else await db(`app_feedback?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ status: body.status === 'open' ? 'open' : 'done' }) });
      return res.status(200).json({ ok: true });
    }
    const owner = String(body.owner || '');
    if (!owner) return fail(res, 400, '회원을 골라 주세요');
    if (action === 'admin-logout') {
      await db(`app_tokens?owner=eq.${enc(owner)}&kind=in.(login,reset,kstate)`, { method: 'DELETE' });
      return res.status(200).json({ ok: true });
    }
    if (action === 'admin-missed-clear') {
      // 캡처로 확인하다 쌓인 '못 읽은 알림'(meta.source = sample)만 한 번에 지우기
      const r = await db(`app_feedback?owner=eq.${enc(owner)}&kind=eq.missed&meta->>source=eq.sample`, { method: 'DELETE', headers: { Prefer: 'return=representation' } });
      if (!r.ok) return fail(res, 502, `지우지 못했어요 (HTTP ${r.status})`);
      const gone = await r.json().catch(() => []);
      return res.status(200).json({ ok: true, deleted: Array.isArray(gone) ? gone.length : 0 });
    }
    if (action === 'admin-dups-clean') {
      // 겹친 내역 지우기: 앱 알림·문자로 들어온 것만, 같은 묶음에서 가장 먼저 들어온 하나는 남김 (직접 입력은 그대로)
      if (String(body.confirm || '') !== '삭제') return fail(res, 400, '확인을 위해 "삭제"를 입력해 주세요');
      const { extra } = await dupScan(owner), ids = [...extra];
      let done = 0;
      for (let k = 0; k < ids.length; k += 200) {
        const r = await db(`transactions?owner=eq.${enc(owner)}&id=in.(${ids.slice(k, k + 200).join(',')})`, { method: 'DELETE' });
        if (!r.ok) return fail(res, 502, `${done}건 지우다가 멈췄어요 (HTTP ${r.status})`);
        done += Math.min(200, ids.length - k);
      }
      return res.status(200).json({ ok: true, deleted: done });
    }
    if (action === 'admin-scan-delete') {
      // 캡처로 넣은 내역(via=scan)만 전부 지우기. 문자·알림·직접 입력은 그대로
      if (String(body.confirm || '') !== '삭제') return fail(res, 400, '확인을 위해 "삭제"를 입력해 주세요');
      const ids = (await allRows(`transactions?select=id&owner=eq.${enc(owner)}&via=eq.scan&order=id.asc`)).map(r => r.id);
      let done = 0;
      for (let k = 0; k < ids.length; k += 200) {
        const r = await db(`transactions?owner=eq.${enc(owner)}&id=in.(${ids.slice(k, k + 200).join(',')})`, { method: 'DELETE' });
        if (!r.ok) return fail(res, 502, `${done}건 지우다가 멈췄어요 (HTTP ${r.status})`);
        done += Math.min(200, ids.length - k);
      }
      return res.status(200).json({ ok: true, deleted: done });
    }
    if (action === 'admin-ai-reset') {
      // 이번 주 무료 AI 사용량만 0으로 (산 토큰·일별 기록은 그대로)
      const pr = (await rows(`profiles?select=settings&owner=eq.${enc(owner)}&limit=1`))[0];
      if (!pr) return fail(res, 404, '회원을 찾을 수 없어요');
      const settings = { ...(pr.settings || {}), aiUsage: { week: weekOf(new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10)), used: 0 } };
      await db(`profiles?owner=eq.${enc(owner)}`, { method: 'PATCH', body: JSON.stringify({ settings }) });
      return res.status(200).json({ ok: true });
    }
    if (action === 'admin-reset') {
      const u = (await rows(`app_users?select=email&owner=eq.${enc(owner)}&limit=1`))[0];
      if (!u) return fail(res, 400, '이메일로 가입한 회원이 아니에요 (카카오·예전 비밀번호 회원)');
      await helpers.sendReset(req, owner, u.email);
      return res.status(200).json({ ok: true, email: u.email.replace(/^(.{2}).*(@.*)$/, '$1***$2') });
    }
    if (action === 'admin-delete') {
      if (isLegacyUser(owner) || isAdmin(owner)) return fail(res, 403, '처음 쓰던 계정·운영자 계정은 여기서 지울 수 없어요');
      if (String(body.confirm || '') !== owner) return fail(res, 400, '확인을 위해 회원 이름을 그대로 입력해 주세요');
      await deleteOwnerData(owner);
      return res.status(200).json({ ok: true });
    }
    return fail(res, 400, '알 수 없는 요청이에요');
  } catch (e) {
    if (tableMissing(e.message)) return fail(res, 503, 'DB 준비가 안 됐어요. docs/supabase-admin.sql 을 Supabase에서 실행해 주세요');
    return fail(res, 500, `서버 오류: ${e.message}`);
  }
}


// ── 앱 심사용 계정: 이메일 로그인 + 예시 내역 (실제 사람 데이터 아님)
const REVIEW_CATS = { 지출: ['식비', '커피/간식', '생활비', '교통', '쇼핑', '의료', '구독', '주거', '통신', '기타'], 수입: ['월급', '부수입', '기타수입'] };
const REVIEW_COLORS = ['#4c8dff', '#22d3ee', '#38bdf8', '#818cf8', '#a78bfa', '#c084fc', '#f472b6', '#fb7185', '#f87171', '#fb923c', '#f59e0b', '#fbbf24', '#a3e635'];
const REVIEW_FIXED = [['월세', 550000, '주거', '계좌이체', 26], ['휴대폰 요금', 65000, '통신', '신용카드', 10], ['넷플릭스', 13500, '구독', '신용카드', 28]];
const REVIEW_DAILY = [
  ['스타벅스', 5600, '커피/간식', '체크카드'], ['김밥천국', 8500, '식비', '체크카드'], ['지하철', 1550, '교통', '체크카드'],
  ['GS25', 3200, '커피/간식', '카카오페이'], ['쿠팡', 32900, '쇼핑', '신용카드'], ['배달의민족', 23000, '식비', '토스'],
  ['이마트', 54300, '생활비', '신용카드'], ['올리브영', 18700, '쇼핑', '체크카드'], ['메가커피', 2000, '커피/간식', '체크카드'],
  ['버스', 1500, '교통', '체크카드'], ['온누리약국', 6000, '의료', '현금'], ['맘스터치', 9800, '식비', '카카오페이'],
];
function reviewTx(now = new Date()) {
  // 오늘까지 최근 40일: 25일 월급, 고정지출은 정한 날, 나머지 날은 하루 1~2건
  const kst = new Date(now.getTime() + 9 * 3600e3);
  const today = Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate());
  const out = [];
  for (let n = 39, k = 0; n >= 0; n--) {
    const d = new Date(today - n * 86400e3), date = d.toISOString().slice(0, 10), dom = d.getUTCDate();
    if (dom === 25) out.push({ date, type: '수입', category: '월급', payment: '계좌이체', amount: 3200000, memo: '월급', is_fixed: false });
    for (const [name, amount, category, payment, day] of REVIEW_FIXED) if (dom === day) out.push({ date, type: '지출', category, payment, amount, memo: name, is_fixed: true });
    for (let j = 0; j < (n % 3 === 0 ? 1 : 2); j++, k++) {
      const [memo, amount, category, payment] = REVIEW_DAILY[k % REVIEW_DAILY.length];
      out.push({ date, type: '지출', category, payment, amount, memo, is_fixed: false });
    }
  }
  return out;
}
async function reviewAccount(res, body) {
  const email = String(body.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return fail(res, 400, '이메일 형식을 확인해 주세요');
  const password = randomBytes(9).toString('base64').replace(/[+/=]/g, '').slice(0, 10) + '7a';
  const have = (await rows(`app_users?select=owner&email=eq.${enc(email)}&limit=1`))[0];
  if (have) {
    const p = (await rows(`profiles?select=settings&owner=eq.${enc(have.owner)}&limit=1`))[0];
    if (!p || !(p.settings || {}).review) return fail(res, 409, '이미 다른 회원이 쓰는 이메일이에요');
    const r = await db(`app_users?owner=eq.${enc(have.owner)}`, { method: 'PATCH', body: JSON.stringify({ pw_hash: hashPassword(password) }) });
    if (!r.ok) return fail(res, 500, '비밀번호를 바꾸지 못했어요');
    return res.status(200).json({ ok: true, email, password, owner: have.owner, created: false });
  }
  const owner = 'u_' + randomBytes(6).toString('hex');
  const must = async (path, data) => { const r = await db(path, { method: 'POST', body: JSON.stringify(data) }); if (!r.ok) throw new Error(`${path.split('?')[0]}: ${(await r.text()).slice(0, 200)}`); };
  await must('app_users', { email, pw_hash: hashPassword(password), owner });
  try {
    await must('profiles', { owner, display_name: '심사', payday: 25, payday_rule: 'before', settings: { review: true }, setup_done: true, household: 'h-' + owner });
    const cats = Object.entries(REVIEW_CATS).flatMap(([type, names]) => names.map(name => ({ owner, type, name })));
    await must('categories', cats.map((c, k) => ({ ...c, color: REVIEW_COLORS[k % REVIEW_COLORS.length] })));
    await must('fixed_expenses', REVIEW_FIXED.map(([name, amount, category]) => ({ owner, name, amount, category, is_active: true })));
    await must('transactions', reviewTx().map(t => ({ ...t, owner })));
  } catch (e) {
    await deleteOwnerData(owner).catch(() => {});
    await db(`app_users?owner=eq.${enc(owner)}`, { method: 'DELETE' }).catch(() => {});
    throw e;
  }
  return res.status(201).json({ ok: true, email, password, owner, created: true });
}
