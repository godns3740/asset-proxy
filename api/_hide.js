// 짝꿍에게 숨기기
//  내 profiles.settings.hidden = [{ id, month, paid }]  (숨긴 내역)
//  내 profiles.settings.hideCredits = 숫자 (산 숨기기 횟수)
//  달마다 1건은 무료, 그 달에 더 숨기려면 산 횟수를 1회 써요.
//  숨긴 내역은 다른 사람에게 보내는 모든 응답에서 빠져요 (서버에서 막음).
//  운영자(ADMIN_OWNERS)는 횟수 제한 없이 숨길 수 있어요 (무료분·산 횟수를 쓰지 않음).
import { isAdmin } from './_support.js';
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const headers = () => ({ apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation' });
const enc = s => encodeURIComponent(s);

export const PRIVATE_KEYS = ['hidden', 'hideCredits', 'aiUsage', 'aiHist', 'aiCredits', 'aiLots'];
export const hiddenSet = settings => new Set(((settings && settings.hidden) || []).map(h => Number(h && h.id)).filter(Boolean));

// 다른 사람에게 보여 줄 때 숨기기 정보는 빼요
export function stripPrivate(p, viewer) {
  if (!p || p.owner === viewer || !p.settings) return p;
  const settings = { ...p.settings };
  for (const k of PRIVATE_KEYS) delete settings[k];
  return { ...p, settings };
}

// viewer 가 아닌 사람들의 숨긴 내역 id
export async function hiddenFor(owners, viewer) {
  const others = [...new Set(owners)].filter(o => o && o !== viewer);
  if (!others.length) return new Set();
  const list = others.map(m => `"${String(m).replace(/"/g, '')}"`).map(enc).join(',');
  const r = await fetch(`${SUPABASE_URL}/rest/v1/profiles?select=owner,settings&owner=in.(${list})`, { headers: headers() });
  const d = await r.json().catch(() => []);
  const out = new Set();
  (Array.isArray(d) ? d : []).forEach(p => hiddenSet(p.settings).forEach(id => out.add(id)));
  return out;
}
export const dropHidden = (rows, ids, viewer) => (Array.isArray(rows) ? rows.filter(t => t.owner === viewer || !ids.has(Number(t.id))) : rows);

// 내 숨기기 현황 (그 달 무료를 썼는지, 남은 산 횟수)
export function hideStatus(settings, month) {
  const hidden = (settings && settings.hidden) || [];
  return { freeUsed: hidden.some(h => h.month === month && !h.paid), credits: Math.max(0, Number((settings || {}).hideCredits) || 0) };
}

// 숨기기 켜기/끄기. 결과: { status, body }
export async function toggleHide(who, id, on) {
  const tid = Number(id);
  if (!tid) return { status: 400, body: { message: '어떤 내역인지 몰라요' } };
  const [tr, pr] = await Promise.all([
    fetch(`${SUPABASE_URL}/rest/v1/transactions?select=id,date,owner&id=eq.${tid}&owner=eq.${enc(who)}`, { headers: headers() }),
    fetch(`${SUPABASE_URL}/rest/v1/profiles?select=settings&owner=eq.${enc(who)}`, { headers: headers() }),
  ]);
  const t = ((await tr.json().catch(() => [])) || [])[0];
  if (!t) return { status: 403, body: { message: '내 내역만 숨길 수 있어요' } };
  const settings = { ...((((await pr.json().catch(() => [])) || [])[0] || {}).settings || {}) };
  const hidden = Array.isArray(settings.hidden) ? settings.hidden.filter(h => h && h.id) : [];
  const month = String(t.date).slice(0, 7);
  const had = hidden.find(h => Number(h.id) === tid);
  let credits = Math.max(0, Number(settings.hideCredits) || 0);
  let next = hidden, used = null;
  if (on) {
    if (had) return { status: 200, body: { hidden: hidden, hideCredits: credits, used: null } };
    const { freeUsed } = hideStatus(settings, month);
    if (isAdmin(who)) used = 'admin';
    else if (!freeUsed) used = 'free';
    else if (credits > 0) { used = 'paid'; credits -= 1; }
    else return { status: 402, body: { message: `${Number(month.slice(5))}월 무료 숨기기를 이미 썼어요`, needCredits: true } };
    next = [...hidden, { id: tid, month, paid: used !== 'free', ...(used === 'admin' ? { admin: true } : {}) }];
  } else {
    if (!had) return { status: 200, body: { hidden, hideCredits: credits, used: null } };
    next = hidden.filter(h => Number(h.id) !== tid);   // 산 횟수는 돌려주지 않아요
  }
  // 지운 내역은 정리 (최근 200건만)
  next = next.slice(-200);
  const r = await fetch(`${SUPABASE_URL}/rest/v1/profiles?owner=eq.${enc(who)}`, { method: 'PATCH', headers: headers(), body: JSON.stringify({ settings: { ...settings, hidden: next, hideCredits: credits } }) });
  if (!r.ok) return { status: 500, body: { message: '저장하지 못했어요' } };
  return { status: 200, body: { hidden: next, hideCredits: credits, used } };
}

// 일반 설정 저장이 숨기기 정보를 덮어쓰지 않게: 서버에 있는 값을 그대로 유지
export async function keepPrivate(who, settings) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/profiles?select=settings&owner=eq.${enc(who)}`, { headers: headers() });
  const cur = ((((await r.json().catch(() => [])) || [])[0]) || {}).settings || {};
  const out = { ...settings };
  for (const k of PRIVATE_KEYS) { if (cur[k] !== undefined) out[k] = cur[k]; else delete out[k]; }
  return out;
}
