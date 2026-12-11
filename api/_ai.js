// AI 토큰: 하루 무료 사용량 + 산 토큰
//  내 profiles.settings.aiUsage = { day: 'YYYY-MM-DD', used: n }   (오늘 쓴 토큰)
//  내 profiles.settings.aiHist  = { 'YYYY-MM-DD': n, ... }        (최근 14일, 화면의 일별 막대)
//  내 profiles.settings.aiCredits = n                             (산 토큰. 하루 무료를 다 쓰면 여기서 빠져요)
// '토큰'은 실제 비용에 맞춘 단위예요: 입력 1 · 출력 5 · 캐시 읽기 0.05 · 캐시 쓰기 1.25
// (모델 가격 비율 그대로라서, 같은 토큰이면 같은 돈이 들어요)
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const headers = () => ({ apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation' });
const enc = s => encodeURIComponent(s);

export const AI_DAILY = 100_000;                       // 하루 무료 토큰
export const AI_PACK = { tokens: 300_000, price: 4900 };  // 원가 약 1,700원 (Opus 입력 $4/MTok 기준) // 추가 토큰 묶음
export const AI_KEYS = ['aiUsage', 'aiHist', 'aiCredits'];

const todayKST = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

// API 응답 usage → 토큰
export function unitsOf(u) {
  if (!u) return 0;
  return Math.ceil((u.input_tokens || 0) + (u.output_tokens || 0) * 5 + (u.cache_read_input_tokens || 0) * 0.05 + (u.cache_creation_input_tokens || 0) * 1.25);
}

export function quotaOf(settings) {
  const s = settings || {}, day = todayKST();
  const used = s.aiUsage && s.aiUsage.day === day ? Math.max(0, Number(s.aiUsage.used) || 0) : 0;
  const credits = Math.max(0, Number(s.aiCredits) || 0);
  const hist = { ...(s.aiHist || {}) }; hist[day] = used;
  return { day, used, limit: AI_DAILY, credits, left: Math.max(0, AI_DAILY - used) + credits, hist, pack: AI_PACK };
}

async function loadSettings(who) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/profiles?select=settings&owner=eq.${enc(who)}`, { headers: headers() });
  return ((((await r.json().catch(() => [])) || [])[0]) || {}).settings || {};
}

export async function getQuota(who) { return quotaOf(await loadSettings(who)); }

// 쓴 만큼 기록: 오늘 무료분을 넘은 만큼은 산 토큰에서 빼요
export async function charge(who, units) {
  const settings = await loadSettings(who);
  const q = quotaOf(settings);
  if (!(units > 0)) return q;
  const before = Math.max(0, AI_DAILY - q.used);
  const used = q.used + units;
  const credits = Math.max(0, q.credits - Math.max(0, units - before));
  const hist = Object.fromEntries(Object.entries({ ...q.hist, [q.day]: used }).sort().slice(-14));
  const next = { ...settings, aiUsage: { day: q.day, used }, aiHist: hist, aiCredits: credits };
  await fetch(`${SUPABASE_URL}/rest/v1/profiles?owner=eq.${enc(who)}`, { method: 'PATCH', headers: headers(), body: JSON.stringify({ settings: next }) }).catch(() => {});
  return quotaOf(next);
}

export const noTokens = q => ({ message: '오늘 AI 토큰을 다 썼어요. 내일 다시 채워지거나, 토큰을 더 살 수 있어요', needTokens: true, ai: q });
