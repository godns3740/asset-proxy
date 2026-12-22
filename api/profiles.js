import { requireAuth, actAs } from './_auth.js';
import { getAll } from './_page.js';
import { hiddenSet, stripPrivate, toggleHide, keepPrivate } from './_hide.js';

// 사람별 설정
//  GET   → { me, household, profiles: [...] }  (같은 그룹 사람만)
//  GET ?boot=1 → 위 + people: { 이름: { tx, fixed, cats, assets } }  (앱 시작용, 한 번에)
//  PATCH → 내 설정만 수정 (display_name, payday, payday_rule, owner_name, settings, setup_done)
//  PATCH ?action=hide { id, on } → 내 내역을 짝꿍에게 숨기기/보이기 (달마다 1건 무료, 더는 산 횟수)
//  다른 사람이 숨긴 내역·숨기기 정보는 응답에서 빠져요
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const headers = () => ({ apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation' });
const FIELDS = ['display_name', 'payday', 'payday_rule', 'owner_name', 'settings', 'setup_done'];

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,PATCH,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-app-token');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (!(await requireAuth(req, res))) return;
  const base = `${SUPABASE_URL}/rest/v1/profiles`;
  try {
    if (req.method === 'GET') {
      const list = req.members.map(m => `"${String(m).replace(/"/g, '')}"`).map(encodeURIComponent).join(',');
      const get = path => fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: headers() });
      const all = path => getAll(`${SUPABASE_URL}/rest/v1/${path}`, { headers: headers() });   // 1000줄이 넘어도 다 받기
      // ?boot=1 : 앱을 켤 때 필요한 것(사람·내역·고정지출·카테고리·자산)을 한 번에. 요청 9번 → 1번
      const [r, ...rest] = await Promise.all([
        get(`profiles?order=created_at.asc&owner=in.(${list})`),
        ...((req.query || {}).boot ? [
          all(`transactions?order=date.desc,id.desc&owner=in.(${list})`),
          all(`fixed_expenses?order=id.asc&owner=in.(${list})`),
          all(`categories?order=type.asc,name.asc,id.asc&owner=in.(${list})`),
          all(`assets?order=id.asc&owner=in.(${list})`),
        ] : []),
      ]);
      const data = await r.json();
      if (!r.ok) return res.status(500).json({ error: data?.message, message: 'profiles 표가 없어요. docs/supabase-multiuser.sql 을 Supabase에서 실행해 주세요.' });
      const hide = new Set();
      (Array.isArray(data) ? data : []).forEach(p => { if (p.owner !== req.owner) hiddenSet(p.settings).forEach(id => hide.add(id)); });
      const out = { me: req.owner, household: req.household, profiles: (Array.isArray(data) ? data : []).map(p => stripPrivate(p, req.owner)) };
      if (rest.length) {
        const [tx, fixed, cats, assets] = await Promise.all(rest.map(x => x.json().then(d => (x.ok && Array.isArray(d) ? d : null)).catch(() => null)));
        if (!tx || !fixed || !cats) return res.status(500).json({ message: '데이터를 불러오지 못했어요' });
        const people = {};
        for (const m of req.members) people[m] = { tx: [], fixed: [], cats: [], assets: [] };
        const put = (rows, k) => (rows || []).forEach(x => { if (people[x.owner]) people[x.owner][k].push(x); });
        put(tx.filter(t => t.owner === req.owner || !hide.has(Number(t.id))), 'tx'); put(fixed, 'fixed'); put(cats, 'cats'); put(assets, 'assets');
        out.people = people;
      }
      return res.status(200).json(out);
    }
    if (req.method === 'PATCH') {
      const who = actAs(req, res);
      if (!who) return;
      if ((req.query || {}).action === 'hide') {
        const r = await toggleHide(who, (req.body || {}).id, !!(req.body || {}).on);
        return res.status(r.status).json(r.body);
      }
      const body = Object.fromEntries(Object.entries(req.body || {}).filter(([k]) => FIELDS.includes(k)));
      if (body.payday !== undefined) body.payday = Math.min(31, Math.max(1, parseInt(body.payday, 10) || 25));
      if (body.payday_rule !== undefined && !['before', 'after', 'same'].includes(body.payday_rule)) delete body.payday_rule;
      if (body.settings && typeof body.settings === 'object') body.settings = await keepPrivate(who, body.settings);
      const r = await fetch(`${base}?owner=eq.${encodeURIComponent(who)}`, { method: 'PATCH', headers: headers(), body: JSON.stringify(body) });
      return res.status(r.ok ? 200 : 500).json(await r.json());
    }
    return res.status(405).json({ message: '지원하지 않는 요청이에요' });
  } catch (e) {
    return res.status(500).json({ message: `서버 오류: ${e.message}` });
  }
}
