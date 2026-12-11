// AI 토큰: 한 주 무료 사용량 + 산 토큰
//  내 profiles.settings.aiUsage = { week: 'YYYY-MM-DD'(월요일), used: n }   (이번 주 쓴 토큰)
//  내 profiles.settings.aiHist  = { 'YYYY-MM-DD': n, ... }        (최근 14일, 화면의 일별 막대)
//  내 profiles.settings.aiCredits = n                             (산 토큰. 한 주 무료를 다 쓰면 여기서 빠져요)
// '토큰'은 실제 비용에 맞춘 단위예요: 입력 1 · 출력 5 · 캐시 읽기 0.05 · 캐시 쓰기 1.25
// (모델 가격 비율 그대로라서, 같은 토큰이면 같은 돈이 들어요)
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const headers = () => ({ apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation' });
const enc = s => encodeURIComponent(s);

export const AI_WEEKLY = 500_000;                      // 한 주(월요일~일요일) 무료 토큰
export const AI_PACK = { tokens: 300_000, price: 4900 };  // 추가 토큰 묶음. 원가 약 1,700원 (Opus 입력 $4/MTok 기준)
export const AI_KEYS = ['aiUsage', 'aiHist', 'aiCredits'];

const todayKST = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
// 그 주 월요일 'YYYY-MM-DD'
export function weekOf(day) {
  const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

// API 응답 usage → 토큰
export function unitsOf(u) {
  if (!u) return 0;
  return Math.ceil((u.input_tokens || 0) + (u.output_tokens || 0) * 5 + (u.cache_read_input_tokens || 0) * 0.05 + (u.cache_creation_input_tokens || 0) * 1.25);
}

//  aiUsage = { week: 이번 주 월요일, used }  (예전 { day, used } 도 이번 주 안이면 이어서 써요)
export function quotaOf(settings) {
  const s = settings || {}, day = todayKST(), week = weekOf(day);
  const u = s.aiUsage || {};
  const uWeek = u.week || (u.day ? weekOf(u.day) : '');
  const used = uWeek === week ? Math.max(0, Number(u.used) || 0) : 0;
  const credits = Math.max(0, Number(s.aiCredits) || 0);
  return { day, week, used, limit: AI_WEEKLY, credits, left: Math.max(0, AI_WEEKLY - used) + credits, hist: { ...(s.aiHist || {}) }, pack: AI_PACK };
}

async function loadSettings(who) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/profiles?select=settings&owner=eq.${enc(who)}`, { headers: headers() });
  return ((((await r.json().catch(() => [])) || [])[0]) || {}).settings || {};
}

export async function getQuota(who) { return quotaOf(await loadSettings(who)); }

// 쓴 만큼 기록: 이번 주 무료분을 넘은 만큼은 산 토큰에서 빼요. 일별 기록(aiHist)은 날마다 더해요
export async function charge(who, units) {
  const settings = await loadSettings(who);
  const q = quotaOf(settings);
  if (!(units > 0)) return q;
  const before = Math.max(0, AI_WEEKLY - q.used);
  const used = q.used + units;
  const credits = Math.max(0, q.credits - Math.max(0, units - before));
  const hist = Object.fromEntries(Object.entries({ ...q.hist, [q.day]: (Number(q.hist[q.day]) || 0) + units }).sort().slice(-14));
  const next = { ...settings, aiUsage: { week: q.week, used }, aiHist: hist, aiCredits: credits };
  await fetch(`${SUPABASE_URL}/rest/v1/profiles?owner=eq.${enc(who)}`, { method: 'PATCH', headers: headers(), body: JSON.stringify({ settings: next }) }).catch(() => {});
  return quotaOf(next);
}

export const noTokens = q => ({ message: '이번 주 AI 토큰을 다 썼어요. 월요일에 다시 채워지거나, 토큰을 더 살 수 있어요', needTokens: true, ai: q });
