import { requireAuth, actAs, canSee } from './_auth.js';
import { getAll, withId } from './_page.js';
import { hiddenFor, dropHidden } from './_hide.js';

// 사람별 데이터 공통 처리
//  GET    ?owner=이름 (생략하면 내 것, all 이면 같은 그룹 모두)  → 같은 그룹(함께 쓰기) 사람 것만 볼 수 있음
//  POST   항상 내 이름으로 저장
//  PATCH  / DELETE  내 것만 고칠 수 있음
//  (첫 번째 사용자만 ?as=이름 으로 다른 사람 것을 대신 추가·수정·삭제 가능)
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const headers = () => ({
  apikey: SUPABASE_KEY,
  Authorization: `Bearer ${SUPABASE_KEY}`,
  'Content-Type': 'application/json',
  Prefer: 'return=representation',
});
const enc = s => encodeURIComponent(s);

async function relay(r, res, okStatus) {
  const data = await r.json().catch(() => null);
  if (!r.ok) {
    const msg = String((data && (data.message || data.hint)) || r.status);
    if (/owner/.test(msg) && /column|does not exist/.test(msg)) {
      return res.status(500).json({ error: msg, message: 'DB에 owner 칸이 없어요. docs/supabase-multiuser.sql 을 Supabase에서 실행해 주세요.' });
    }
    if (r.status === 409 || /duplicate key/.test(msg)) return res.status(409).json({ error: msg, message: '같은 이름이 이미 있어요' });
    return res.status(r.status).json({ error: msg, message: `DB 오류: ${msg}` });
  }
  return res.status(okStatus).json(data);
}

export function crudHandler(table, { order = 'id.asc', extraFilters } = {}) {
  return async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-app-token');
    if (req.method === 'OPTIONS') return res.status(200).end();
    if (!(await requireAuth(req, res))) return;
    const base = `${SUPABASE_URL}/rest/v1/${table}`;
    const q = req.query || {};
    const me = req.method === 'GET' ? req.owner : actAs(req, res);
    if (!me) return;
    try {
      if (req.method === 'GET') {
        if (q.owner && q.owner !== 'all' && !canSee(req, q.owner)) return res.status(403).json({ error: 'forbidden', message: '볼 수 없는 사용자예요' });
        const who = q.owner === 'all' ? `&owner=in.(${req.members.map(m => `"${String(m).replace(/"/g, '')}"`).map(enc).join(',')})` : `&owner=eq.${enc(q.owner || me)}`;
        const r = await getAll(`${base}?order=${withId(order)}${who}${extraFilters ? extraFilters(q) : ''}`, { headers: headers() });   // 1000줄이 넘어도 다 받기
        // 내역: 다른 사람이 숨긴 건 빼고 보내요
        if (table === 'transactions' && r.ok && (q.owner || me) !== me) {
          const rows = await r.json().catch(() => []);
          const ids = await hiddenFor(Array.isArray(rows) ? rows.map(t => t.owner) : [], me);
          return res.status(200).json(dropHidden(rows, ids, me));
        }
        return relay(r, res, 200);
      }
      if (req.method === 'POST') {
        const rows = Array.isArray(req.body) ? req.body : [req.body];
        const body = rows.map(({ id, owner, created_at, ...rest }) => ({ ...rest, owner: me }));
        if (!Array.isArray(req.body)) return relay(await fetch(base, { method: 'POST', headers: headers(), body: JSON.stringify(body[0]) }), res, 201);
        // 여러 건을 한 번에 넣을 때 DB는 모든 건의 항목(키)이 같아야 해요 ("All object keys must match").
        // 캡처로 읽은 내역은 건마다 항목이 조금씩 달라서, 항목 모양이 같은 것끼리 묶어 넣고 원래 순서로 돌려줘요
        const groups = new Map();
        body.forEach((row, i) => { const k = Object.keys(row).sort().join(','); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(i); });
        const out = new Array(body.length);
        for (const idx of groups.values()) {
          const r = await fetch(base, { method: 'POST', headers: headers(), body: JSON.stringify(idx.map(i => body[i])) });
          if (!r.ok) return relay(r, res, 201);
          const saved = await r.json().catch(() => []);
          idx.forEach((i, n) => { out[i] = Array.isArray(saved) ? saved[n] : undefined; });
        }
        return res.status(201).json(out.filter(Boolean));
      }
      if (req.method === 'PATCH') {
        const { id, owner, created_at, ...fields } = req.body || {};
        const r = await fetch(`${base}?id=eq.${enc(id)}&owner=eq.${enc(me)}`, { method: 'PATCH', headers: headers(), body: JSON.stringify(fields) });
        const data = await r.json().catch(() => null);
        if (r.ok && Array.isArray(data) && !data.length) return res.status(403).json({ error: 'forbidden', message: '다른 사람의 데이터는 고칠 수 없어요' });
        if (!r.ok) return relay({ ok: false, status: r.status, json: async () => data }, res, 200);
        return res.status(200).json(data);
      }
      if (req.method === 'DELETE') {
        const r = await fetch(`${base}?id=eq.${enc(q.id)}&owner=eq.${enc(me)}`, { method: 'DELETE', headers: headers() });
        const data = await r.json().catch(() => null);
        if (r.ok && Array.isArray(data) && !data.length) return res.status(403).json({ error: 'forbidden', message: '다른 사람의 데이터는 지울 수 없어요' });
        if (!r.ok) return relay({ ok: false, status: r.status, json: async () => data }, res, 200);
        return res.status(200).json({ deleted: q.id });
      }
      return res.status(405).json({ error: 'Method not allowed', message: '지원하지 않는 요청이에요' });
    } catch (e) {
      return res.status(500).json({ error: e.message, message: `서버 오류: ${e.message}` });
    }
  };
}
