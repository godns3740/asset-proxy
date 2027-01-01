import { requireAuth } from './_auth.js';
import { parseSms, pickCategory } from './_sms-parse.js';
import { parsePush } from './_push-parse.js';
import { recordMissed } from './_support.js';
import { instOf, instOfCard, cardOf, applyMyCards, billPaidText, cardBillName } from './_inst.js';
import { findSettleTarget, SETTLE_CAT } from './_settle.js';
import { expectedPayday, addDays, ymShift } from './_budget.js';

// 아이폰 단축어가 은행 문자를, 안드로이드 '가계부 연결' 앱이 은행·카드 앱 알림을 보내면 거래내역에 저장합니다.
// 안드로이드 앱은 본문에 {"source":"android","app":"앱 이름"} 을 같이 보냄.
// POST /api/sms  헤더 x-app-token, 본문 {"text":"문자 전체"} (또는 text/plain 본문)
// ?dryRun=1 이면 저장하지 않고 해석 결과만 돌려줍니다.
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const headers = () => ({
  'apikey': SUPABASE_KEY,
  'Authorization': `Bearer ${SUPABASE_KEY}`,
  'Content-Type': 'application/json',
  'Prefer': 'return=representation',
});
const won = n => n.toLocaleString('ko-KR') + '원';
const norm = s => String(s || '').toLowerCase().replace(/[\s()（）\[\]·._-]/g, '');
// 카드인지 이체인지 물어볼 기록 표시 (앱의 PAY_ASK 와 같아야 해요)
const PAY_ASK = '결제수단 확인';
// 고정지출 이름과 문자에 찍히는 이름이 다른 경우의 별칭
const FIXED_ALIASES = [
  [/휴대폰|통신|핸드폰/, /SK텔레콤|SKT|(^|[^A-Z])KT([^A-Z]|$)|LG유플러스|U\+|알뜰/i],
  [/클로드|claude/i, /ANTHROPIC|CLAUDE/i],
  [/넷플릭스/, /NETFLIX|넷플릭스/i],
  [/icloud|아이클라우드/i, /APPLE|ICLOUD/i],
  [/capcut|캡컷/i, /APPLE|CAPCUT/i],
  [/마운자로/, /브이에스라인|VS ?라인|VSLINE/i],
  [/비타민/, /와우바이오텍/],
  [/가스/, /가스/],
  [/티빙/, /TVING|티빙/i],
  [/노션/, /NOTION|노션/i],
  [/이모티콘/, /이모티콘/],
  [/인터넷/, /인터넷|SK브로드밴드|(^|[^A-Z])KT([^A-Z]|$)|LG유플러스|두우정보통신/i],
];
// ─── 사람별 설정 (profiles 표) ───────────────────────────────
// 신용카드 카드값이 빠져나간 날·금액 (카드사마다 최근 6번). 은행 문자와 카드사 안내가 둘 다 와도 한 번만
async function noteBillPaid(base, owner, issuer, date, amount) {
  const raw = await fetch(`${base}/profiles?select=settings&owner=eq.${enc(owner)}&limit=1`, { headers: headers() }).then(r => r.json());
  if (!Array.isArray(raw) || !raw[0]) return false;
  const settings = raw[0].settings || {}, all = { ...(settings.billPaid || {}) };
  const list = (all[issuer] || []).filter(x => !(x.amount === amount && Math.abs(Date.parse(x.date) - Date.parse(date)) <= 3 * 86400e3));
  all[issuer] = [...list, { date, amount }].sort((a, b) => a.date.localeCompare(b.date)).slice(-6);
  const r = await fetch(`${base}/profiles?owner=eq.${enc(owner)}`, { method: 'PATCH', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify({ settings: { ...settings, billPaid: all } }) });
  return r.ok;
}
const enc = s => encodeURIComponent(s);
// 들어온 돈이 월급처럼 보이는지 (회사 이름만 찍혀 '급여' 같은 말이 없을 때)
const bankKey = s => norm(s).replace(/은행$/, '');
function guessSalary(p, text, appName, profile) {
  const name = String(p.merchant || '').trim();
  if (name.length < 2) return false;
  if (profile.owner_name && norm(name).includes(norm(profile.owner_name))) return false;   // 내 통장끼리 옮긴 돈
  if (/^[가-힣]{2,3}$/.test(name)) return false;   // 사람 이름으로 보이면 (보낸 사람)
  if (/이자|환급|환불|캐시백|정산|취소|예금|적금|보험금|대출|카드|입금|출금|이체|알 ?수 ?없음|^은행|\*/.test(name)) return false;   // 보낸 곳을 모르거나 가려진 이름
  const bank = profile.settings.salaryBank;
  const src = instOf(text, appName) || p.bank || '';
  if (bank && src && bankKey(src) !== bankKey(bank)) return false;   // 고른 월급 통장이 아닌 곳으로 들어온 돈
  const day = Number(profile.payday) || 25, rule = profile.payday_rule || 'before', key = String(p.date || '').slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(key)) return false;
  return [-1, 0, 1].some(k => { const pd = expectedPayday(ymShift(key, k), day, rule); return p.date >= addDays(pd, -3) && p.date <= addDays(pd, 3); });
}
// 월급으로 넣은 이름을 '월급 문자에 찍히는 이름'에 더해 두면, 다음부터는 날짜와 상관없이 월급으로 분류돼요
async function rememberSalaryName(base, owner, name, bank = '') {
  try {
    const r = await fetch(`${base}/profiles?select=settings&owner=eq.${enc(owner)}&limit=1`, { headers: headers() });
    const row = (await r.json())[0];
    if (!row) return;
    const st = row.settings || {}, list = (st.salaryNames || []).filter(Boolean);
    const learnBank = bank && !st.salaryBank;   // 월급 통장을 안 골랐으면 월급이 들어온 곳을 월급 통장으로 기억
    if (list.some(n => name.includes(n)) && !learnBank) return;
    const next = { ...st, salaryNames: list.some(n => name.includes(n)) ? list : [...list, name].slice(-10) };
    if (learnBank) next.salaryBank = bank;
    await fetch(`${base}/profiles?owner=eq.${enc(owner)}`, { method: 'PATCH', headers: headers(), body: JSON.stringify({ settings: next }) });
  } catch (e) { /* 기억 못 해도 이번 기록은 그대로 */ }
}

async function loadProfile(base, owner) {
  const fallback = owner === (process.env.APP_OWNER || '규원')
    ? { owner_name: process.env.OWNER_NAME, settings: { balanceAssets: { '카카오뱅크': '카카오뱅크 주거래', '신한': '신한은행 통장' }, safeboxAsset: '카카오뱅크 세이프박스' } }
    : { owner_name: '', settings: {} };
  try {
    const r = await fetch(`${base}/profiles?owner=eq.${enc(owner)}&limit=1`, { headers: headers() });
    const rows = await r.json();
    if (r.ok && Array.isArray(rows) && rows[0]) return { ...fallback, ...rows[0], owner_name: rows[0].owner_name || fallback.owner_name, settings: { ...fallback.settings, ...(rows[0].settings || {}) } };
  } catch (e) { /* 설정이 없으면 기본값 */ }
  return fallback;
}

// ─── 통장 잔액 맞추기 ───────────────────────────────────────
// 문자를 보내는 통장 → 자산 목록의 이름 (사람마다 settings.balanceAssets / safeboxAsset)
async function syncBalances(base, p, owner, profile) {
  const ASSET_FOR_BANK = profile.settings.balanceAssets || {};
  const SAFEBOX_ASSET = profile.settings.safeboxAsset;
  const when = `${p.date.slice(5).replace('-', '/')}${p.time ? ' ' + p.time : ''}`;
  const done = [];
  // key: 같은 문자를 두 번 받았는지 확인하는 표시. 잔액을 그대로 덮어쓰는 경우는 두 번 해도 같아서 필요 없음
  const update = async (name, fn, key) => {
    const r = await fetch(`${base}/assets?select=id,amount,memo&name=eq.${enc(name)}&owner=eq.${enc(owner)}`, { headers: headers() });
    const rows = await r.json();
    if (!Array.isArray(rows) || !rows.length) return;
    const stamp = `[문자 ${when}${key ? '|' + key : ''}]`;
    let shown = null;
    await Promise.all(rows.map(a => {
      const memo = String(a.memo || '');
      if (key && memo.includes(stamp)) return null;
      const amount = fn(Number(a.amount));
      if (shown === null) shown = amount;
      const clean = memo.replace(/\s*\[(문자|직접|캡처) [^\]]*\]/g, '').trim();
      return fetch(`${base}/assets?id=eq.${a.id}`, { method: 'PATCH', headers: headers(), body: JSON.stringify({ amount, memo: (clean + ' ' + stamp).trim() }) });
    }));
    if (shown !== null) done.push(`${name.replace(/^카카오뱅크 /, '')} 잔액 ${won(shown)}`);
  };
  if (p.balance !== null && ASSET_FOR_BANK[p.bank]) await update(ASSET_FOR_BANK[p.bank], () => p.balance);
  if (p.isSafebox && p.bank === '카카오뱅크' && SAFEBOX_ASSET) await update(SAFEBOX_ASSET, v => Math.max(0, v + (p.kind === '출금' ? p.amount : -p.amount)), `${p.kind}${p.amount}`);
  return done;
}

// 카카오뱅크는 체크카드 결제도 "출금"으로 보내서, 받는 쪽 이름으로 결제수단을 추정합니다
// hasCheck: 이 은행 체크카드를 등록해 뒀는지 (처음 설정 · 카드 설정)
// 카드 가맹점 표기 (해외 결제·구독: 'ANTHROPIC* CLAUDE SUB', 'NETFLIX.COM' 등) — 이체에는 안 나와요
export const CARD_MERCHANT = /[A-Z]{3,}\*|\.COM\b/;
function guessPayment(p, ruleCategory, fixedHit, hasCheck = false) {
  if (p.type !== '지출' || p.payment !== '계좌이체' || p.kind !== '출금') return p.payment;
  if (hasCheck && CARD_MERCHANT.test(p.merchant)) return '체크카드';   // 구독·해외 결제는 고정지출이어도 카드
  if (fixedHit) return '계좌이체';                                   // 자동이체로 나가는 고정지출
  if (brandOf(p.merchant)) return '계좌이체';                         // 카카오페이 등 페이로 옮긴 돈 (충전)
  const personLike = /^간편이체/.test(p.merchant) || /^[가-힣]{2,4}$/.test(p.merchant);
  if (personLike && ruleCategory === '기타') return '계좌이체';        // 사람에게 보낸 돈
  // 통장 '출금'에 가게 이름만 찍힌 건 체크카드 결제일 수도, 가게·회사로 보낸 이체일 수도 있어요.
  // 이 은행 체크카드를 등록한 사람만 카드로 보고, 아니면 이체로 둬요 (카드 사용액에 이체가 섞이지 않게)
  if (/충전|적금|청약|예금|저축|이체|송금|토뱅|카뱅|보험|대출|월세|관리비/.test(p.merchant)) return '계좌이체';   // 저축·충전·납부는 이체
  // 여기까지 오면 문자만으로는 카드인지 이체인지 몰라요 → 짐작해서 넣고 '확인'에서 한 번 물어봐요
  p.payAsk = true;
  return hasCheck ? '체크카드' : '계좌이체';
}
export function matchFixed(merchant, list, amount) {
  const m = norm(merchant);
  const hits = list.filter(f => {
    if (f.is_active === false) return false;
    const n = norm(f.name);
    if (n.length >= 2 && (m.includes(n) || (m.length >= 2 && n.includes(m)))) return true;
    return FIXED_ALIASES.some(([fixedRe, smsRe]) => fixedRe.test(f.name) && smsRe.test(merchant));
  });
  // 여러 개가 걸리면 금액이 가장 비슷한 것 (예: 앱스토어 → iCloud / CapCut)
  const best = hits.sort((a, b) => Math.abs(Number(a.amount) - amount) - Math.abs(Number(b.amount) - amount))[0];
  if (best) return best;
  // 이름 앞부분이 같고 금액이 정확히 같으면 (예: "쿠팡 주식회사" 7,890원 → 쿠팡와우)
  return list.find(f => f.is_active !== false && norm(f.name).length >= 2 && m.includes(norm(f.name).slice(0, 2)) && Number(f.amount) === amount) || null;
}

// 안드로이드 연결 앱(Filter.java)과 같은 기준: 금액 + 돈이 오갔다는 단어
// 1원·9원 같은 작은 금액도: 입금·결제 같은 말 바로 앞뒤에 붙은 금액은 자릿수와 상관없이
const MONEY_AMOUNT = /[0-9]{1,3}(,[0-9]{3})+\s*원|[0-9]{3,}\s*원|(입금|출금|승인|결제|이체|사용|송금)\s*[0-9][0-9,]*\s*원?|[0-9][0-9,]*\s*원\s*(입금|출금|승인|결제|이체|사용|송금)/;
const MONEY_WORD = /입금|출금|승인|결제|이체|취소|잔액|사용|일시불|할부|송금|충전|환불|지급|보냈|받았|도착/;
// 문자 규칙이 가게·사람 이름을 못 찾은 경우 (AI가 더 잘 읽음)
const WEAK_MERCHANT = /^(알 수 없음|은행 (입금|출금|결제)|[\d,]+원.*)$/;
// 보낸·받는 사람이 가려졌거나(****) '입금'처럼 이름이 아닌 것: 사람 이름(정산)으로 보지 않고, 내 다른 계좌와 짝이 맞으면 '내 계좌 이동'
const NO_NAME = /^(\*+|입금|출금|송금|이체|받은\s*돈|보낸\s*돈|내\s*계좌|내\s*통장|.*\*{3,}.*)$/;

// 페이 충전: 카카오페이 등에 잔액이 모자라 은행에서 자동으로 채운 돈은 내 돈을 옮긴 것이라, 페이 결제가 따로 기록되면 충전은 빼야 함
//  은행 문자 "출금 20,000원 카카오페이" + 카카오페이 결제 알림 → 결제만 남김 (순서는 어느 쪽이 먼저 와도 됨, 10분 안)
const PAY_BRANDS = [['카카오페이', /카카오\s*페이|카카오\s*머니/], ['네이버페이', /네이버\s*페이/], ['토스', /토스\s*페이|토스\s*머니/], ['페이코', /페이코|PAYCO/i]];
const CHARGE_MIN = 10;
const brandOf = s => (PAY_BRANDS.find(([, re]) => re.test(s || '')) || [])[0] || null;
const memoTime = m => { const x = / · (\d{2}):(\d{2})/.exec(m || ''); return x ? `${x[1]}:${x[2]}` : null; };
const minutesOf = (date, time) => (date && time ? Date.parse(`${date}T${time}:00Z`) / 60000 : null);
/** 은행에서 페이로 빠져나간 돈(충전)인지: 계좌이체 출금이고 받는 곳이 페이 */
export const isPayCharge = t => t.type === '지출' && t.payment === '계좌이체' && !t.is_fixed && !!brandOf(String(t.memo || '').split(' · ')[0]);
/** 같은 페이로 한 결제인지 (충전 기록은 제외) */
export const isPayPayment = (t, brand) => t.type === '지출' && !isPayCharge(t) && (t.payment === brand || brandOf(t.memo) === brand);
/** 새 기록(tx)과 10분 안에 짝이 되는 충전/결제 기록 찾기 */
export function findChargePair(tx, recent) {
  const at = minutesOf(tx.date, memoTime(tx.memo));
  if (at == null || tx.type !== '지출') return null;
  const near = t => { const m = minutesOf(t.date, memoTime(t.memo)); return m != null && Math.abs(m - at) <= CHARGE_MIN; };
  if (isPayCharge(tx)) {
    const brand = brandOf(tx.memo.split(' · ')[0]);
    const pay = recent.find(t => t.id !== tx.id && near(t) && isPayPayment(t, brand));
    return pay ? { role: 'charge', brand, other: pay } : null;
  }
  const brand = tx.payment === '카카오페이' || tx.payment === '토스' ? tx.payment : brandOf(tx.memo);
  if (!brand) return null;
  const charge = recent.find(t => t.id !== tx.id && near(t) && isPayCharge(t) && brandOf(t.memo.split(' · ')[0]) === brand);
  return charge ? { role: 'payment', brand, other: charge } : null;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-app-token');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (!(await requireAuth(req, res, { sms: true }))) return;
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed', message: '방법(메소드)을 POST로 설정해 주세요' });

  const body = req.body;
  let text = typeof body === 'string' ? body : (body?.text || body?.message || '');
  // 아이폰(iOS 27~) 단축어 자동화 '앱에서 알림을 받을 때': 앱 이름·제목·본문을 따로 보내요 { app, title, body }
  // 문자·앱 알림 트리거가 한 단축어에 같이 있으면 text(메시지)와 title·body(알림)가 같이 와요:
  //  제목·본문이 차 있고 text가 Web발신 문자가 아니면 앱 알림 (알림으로 실행될 때 '메시지' 변수에 알림 글이 들어오기도 해요)
  const iosPush = !!body && typeof body === 'object' && [body.title, body.body].some(v => typeof v === 'string' && v.trim()) && !/Web\s*발신/.test(text);
  if (iosPush) {
    // 두 칸에 같은 '알림' 변수를 넣으면 같은 글이 두 번 와요: 겹치면 한 번만
    const t0 = String(body.title || '').trim(), b0 = String(body.body || '').trim();
    text = (t0 && b0 && (b0.includes(t0) || t0.includes(b0)) ? (b0.length >= t0.length ? b0 : t0) : [t0, b0].filter(Boolean).join('\n')).slice(0, 2000);
  }
  // 앱 알림은 광고·공지도 같이 와요: 금액이 없으면 AI를 부르지 않고 조용히 넘김 (단축어 필터를 안 걸어도 되게)
  if (iosPush && !MONEY_AMOUNT.test(text)) return res.status(200).json({ ok: true, skipped: true, message: '돈 알림이 아니라 넘겼어요' });
  // 아이폰 앱의 'Apple Pay 결제 기록' 동작: 단축어 자동화(거래 → Apple Pay로 결제할 때)가 금액·가게·카드 이름을 보내요
  const applePay = body && typeof body === 'object' && body.source === 'applepay';
  let apP = null;
  if (applePay) {
    const rawAmt = String(body.amount ?? '').trim(), merchant = String(body.merchant || '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Apple Pay';
    const card = String(body.card || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    // 원화만: '₩2,500', '2,500원', '2500' 은 되고 '$11.50' 처럼 다른 돈은 기록하지 않아요
    if (/[$€£¥]|USD|EUR|JPY/i.test(rawAmt)) return res.status(422).json({ ok: false, message: '원화 결제만 기록해요' });
    const amount = Math.round(Number(rawAmt.replace(/[^\d.]/g, '')) || 0);
    if (!(amount > 0)) return res.status(422).json({ ok: false, message: '금액을 읽지 못했어요' });
    const k = new Date(Date.now() + 9 * 3600e3);
    text = `${card} 승인 ${amount.toLocaleString('ko-KR')}원 ${merchant}`;
    const issuer = instOfCard(card);
    apP = { ok: true, labeled: true, kind: '승인', isCancel: false, type: '지출', amount, date: k.toISOString().slice(0, 10),
      time: `${String(k.getUTCHours()).padStart(2, '0')}:${String(k.getUTCMinutes()).padStart(2, '0')}`, merchant,
      payment: /체크/.test(card) || (issuer && !/카드$/.test(issuer)) ? '체크카드' : '신용카드',   // 은행 카드(카카오뱅크·토스뱅크)는 체크카드
      isSelfTransfer: false, isSafebox: false, balance: null, bank: issuer || '', card, isCardSms: true };
  }
  const base = `${SUPABASE_URL}/rest/v1`;
  const me = req.owner, mine = `&owner=eq.${enc(me)}`;
  const profile = await loadProfile(base, me);
  // 단축어가 처음으로 문자를 보내 오면 표시 (앱의 '시작하기' 체크리스트에서 자동 기록이 켜졌는지 확인)
  if (!req.query?.dryRun && !profile.settings.smsOk) {
    try {
      const raw = await fetch(`${base}/profiles?select=settings&owner=eq.${enc(me)}&limit=1`, { headers: headers() }).then(r => r.json());
      if (Array.isArray(raw) && raw[0]) await fetch(`${base}/profiles?owner=eq.${enc(me)}`, { method: 'PATCH', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify({ settings: { ...(raw[0].settings || {}), smsOk: new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10) } }) });
    } catch (e) { /* 표시는 못 해도 기록은 계속 */ }
  }
  // 앱 설정 화면의 '연결 테스트' 문자: 가계부에 남기지 않고 받은 시각만 표시 (앱이 이걸 보고 '잘 연결됐어요')
  if (/머니머니\s*연결\s*테스트/.test(text)) {
    if (!req.query?.dryRun) try {
      const raw = await fetch(`${base}/profiles?select=settings&owner=eq.${enc(me)}&limit=1`, { headers: headers() }).then(r => r.json());
      if (Array.isArray(raw) && raw[0]) await fetch(`${base}/profiles?owner=eq.${enc(me)}`, { method: 'PATCH', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify({ settings: { ...(raw[0].settings || {}), smsTestAt: new Date().toISOString() } }) });
    } catch (e) { /* 표시를 못 해도 응답은 */ }
    return res.status(200).json({ ok: true, test: true, message: '연결 테스트 문자를 받았어요' });
  }
  let p = apP || parseSms(text, undefined, { ownerName: profile.owner_name });
  // 안드로이드 연결 앱이 보낸 은행·카드 앱 푸시: 문구가 앱마다 달라서 AI로 읽음 (은행 문자 [Web발신]은 문자 규칙 그대로)
  const fromApp = (body && typeof body === 'object' && body.source === 'android') || iosPush;
  const appName = fromApp ? String(body.app || '').slice(0, 40) : '';
  // 처음 보는 은행·카드 문자도 놓치지 않게: 문자 규칙으로 못 읽었지만 돈 얘기(금액 + 입금·결제 같은 단어)면 AI로 한 번 더 읽음
  const looksMoney = MONEY_AMOUNT.test(text) && MONEY_WORD.test(text);
  // 항목 이름으로 정확히 읽힌 카드 알림(하나카드 RCS 등)은 AI를 다시 부르지 않음
  const sure = p.ok && p.labeled && !WEAK_MERCHANT.test(p.merchant || '');
  if (!applePay && !sure && ((fromApp && !/Web\s*발신/.test(text)) || (looksMoney && (!p.ok || WEAK_MERCHANT.test(p.merchant || ''))))) {
    const ai = await parsePush(text, profile.owner_name, appName);
    if (ai && (ai.ok || !p.ok)) p = ai;
  }
  // 안드로이드 앱(0.4.4~)이 알림이 뜬 시각을 같이 보내요: 글에 시각이 없으면 그 시각으로 (다시 올라온 알림도 같은 시각이라 한 번만 저장됨)
  const at = fromApp ? Number(body.at) : 0;
  if (p.ok && p.timeGuessed && at > 0 && Math.abs(Date.now() - at) < 7 * 86400e3) {
    const k = new Date(at + 9 * 3600e3), pd = n => String(n).padStart(2, '0');
    p.date = `${k.getUTCFullYear()}-${pd(k.getUTCMonth() + 1)}-${pd(k.getUTCDate())}`; p.time = `${pd(k.getUTCHours())}:${pd(k.getUTCMinutes())}`; p.timeGuessed = false;
  }
  if (!p.ok) {
    // 그래도 못 읽은 돈 알림은 '기록 못 한 알림'에 남김 (숫자는 가려서, 14일 보관. 사용자가 앱에서 보고 직접 넣거나 운영자에게 알려줄 수 있음)
    if (looksMoney && !req.query?.dryRun) await recordMissed(me, text, { source: iosPush ? 'ios-push' : fromApp ? 'android' : 'shortcut', app: appName || (fromApp ? '' : '문자'), reason: String(p.reason || '').slice(0, 80) }, profile.owner_name);
    return res.status(422).json({ ok: false, message: `기록 못 함: ${p.reason}` });
  }

  try {
    const [cr, fr] = await Promise.all([
      fetch(`${base}/categories?select=name,type${mine}`, { headers: headers() }),
      fetch(`${base}/fixed_expenses?select=name,category,is_active,amount${mine}`, { headers: headers() }),
    ]);
    const cats = await cr.json();
    const fixedList = await fr.json().catch(() => []);
    const names = Array.isArray(cats) ? cats.filter(c => c.type === p.type).map(c => c.name) : [];
    // 고정지출 목록의 이름과 겹치는 출금이면 고정지출로 표시 (변동지출 합계에서 빠짐)
    // 사람별 고정지출 별칭 (settings.fixedAliases { '대출이자': ['계좌번호 등'] }) — 문자에 이름 대신 계좌번호만 찍히는 자동이체용
    const aliasMap = profile.settings.fixedAliases || {};
    const aliasHit = p.type === '지출' && Array.isArray(fixedList)
      ? fixedList.find(f => f.is_active !== false && (aliasMap[f.name] || []).some(k => k && (text.includes(k) || String(p.merchant || '').replace(/\s/g, '') === String(k).replace(/\s/g, '')))) : null;
    const fixedHit = aliasHit || (p.type === '지출' ? matchFixed(p.merchant, Array.isArray(fixedList) ? fixedList : [], p.amount) : null);
    let category = pickCategory(p.merchant, p.type, names, p.time);
    // 처음 설정에서 적은 "월급 문자에 찍히는 이름"이면 월급으로
    const salaryNames = (profile.settings.salaryNames || []).filter(Boolean);
    if (p.type === '수입' && salaryNames.some(n => p.merchant.includes(n))) category = names.find(n => n === '월급' || n === '급여') || category;
    const ruleCategory = category;
    if (fixedHit && fixedHit.category && names.includes(fixedHit.category)) category = fixedHit.category;
    // 자동 분류가 안 되면, 예전에 같은 가게·사람을 직접 정리한 카테고리를 따릅니다
    if (!fixedHit && (category === '기타' || category === '기타수입') && p.merchant.length >= 2 && !/^토스페이|ATM|현금|쿠팡(?!이츠)|네이버페이/i.test(p.merchant)) {
      const lr = await fetch(`${base}/transactions?select=category,memo${mine}&type=eq.${enc(p.type)}&category=neq.${enc('기타')}&category=neq.${enc('기타수입')}&or=(memo.like.${enc(p.merchant + ' · *')},memo.like.${enc('*(' + p.merchant + ') · *')},memo.eq.${enc(p.merchant)})&order=date.desc&limit=1`, { headers: headers() });
      const learned = await lr.json().catch(() => []);
      if (Array.isArray(learned) && learned[0] && names.includes(learned[0].category)) category = learned[0].category;
    }
    // 월급 추정: 회사 이름만 찍혀서 월급인지 모를 때, 월급 통장으로 월급날 앞뒤 3일 안에 100만 원 넘게 들어오면 월급으로 넣고 그 이름을 기억해요
    let salaryLearn = '';
    const salCat = names.find(n => n === '월급') || names.find(n => n === '급여');
    if (p.type === '수입' && salCat && !fixedHit && ['기타수입', '기타'].includes(category) && p.amount >= 1000000 && !profile.settings.noSalary
      && guessSalary(p, text, appName, profile)) { category = salCat; salaryLearn = p.merchant.trim(); }
    // 문자 이름에 고정지출 이름이 없으면 앞에 붙여서, 앱이 이름으로 고정지출을 찾을 수 있게 (예: 쿠팡와우 (쿠팡 주식회사))
    const shown = fixedHit && !norm(p.merchant).includes(norm(fixedHit.name)) ? `${fixedHit.name} (${p.merchant})` : p.merchant;
    // 알림에 시각이 없으면 받은 지금 시각을 붙여 둬요 (나중에 같은 거래가 또 오면 시각으로 구분)
    const kst = new Date(Date.now() + 9 * 3600e3), nowT = `${String(kst.getUTCHours()).padStart(2, '0')}:${String(kst.getUTCMinutes()).padStart(2, '0')}`;
    const memo = p.time ? `${shown} · ${p.time}` : p.date === kst.toISOString().slice(0, 10) ? `${shown} · ${nowT}` : shown;
    const instGuess = instOf(text, appName) || p.bank || '';
    // 이 은행 체크카드를 등록했는지 (예전 '체크카드' 묶음에 카드사를 정해 둔 것도)
    const hasCheck = Object.entries(profile.settings.cards || {}).some(([k, v]) => v && !v.same && (v.kind === 'check' || (!v.kind && k === '체크카드')) && instGuess && (v.issuer === instGuess || k.startsWith(instGuess)));
    const tx = { date: p.date, type: p.type, category, payment: guessPayment(p, ruleCategory, fixedHit, hasCheck), memo, amount: p.amount, is_fixed: !!fixedHit, owner: me };
    // 어느 은행·카드 알림인지(source), 어느 카드인지(card), 문자/앱 알림(via) — docs/supabase-cards.sql 의 칸
    const via = applePay ? 'applepay' : fromApp && !/Web\s*발신/.test(text) ? 'push' : 'sms';
    let source = applePay ? (p.bank || null) : instOf(text, appName) || (p.bank || null);
    // 앱 알림 글에 은행 이름이 없으면 (카카오뱅크: '박○○ → 입출금통장(1234)') 같은 계좌 끝 4자리로 전에 기록된 은행을 따라가요
    const l4 = !source && /\((\d{4})\)/.exec(text)?.[1];
    if (l4) {
      const pr = await fetch(`${base}/transactions?select=source${mine}&source=not.is.null&memo=like.${enc(`*(${l4})*`)}&order=id.desc&limit=1`, { headers: headers() }).catch(() => null);
      const prev = pr && pr.ok ? await pr.json().catch(() => []) : [];
      if (Array.isArray(prev) && prev[0]?.source) source = prev[0].source;
    }
    // 보낸·받는 사람이 가려진 입출금은 '입금' 대신 '토스뱅크 입금'처럼 은행 이름을 앞에
    if (source && NO_NAME.test(String(p.merchant || '').trim())) tx.memo = String(tx.memo).replace(/^.*?(?= · \d{2}:\d{2}$|$)/, `${source} ${p.type === '수입' ? '입금' : '출금'}`);
    Object.assign(tx, { source, via, card: cardOf(text, tx.payment, source) });
    // 처음 설정에서 등록한 카드로 신용/체크 바로잡기 (체크카드 문자에도 '일시불'이 찍히는 카드사가 있어서)
    Object.assign(tx, applyMyCards(tx, text, source, profile.settings.cards));
    // 카드인지 이체인지 애매한 출금: 이 가게를 전에 답해 줬으면 그대로, 아니면 '확인'에서 물어봄
    if (p.payAsk && !fixedHit) {
      const rule = (profile.settings.payRules || {})[norm(p.merchant)];
      if (rule === '체크카드' || rule === '계좌이체') { tx.payment = rule; if (rule !== '체크카드') tx.card = null; }
      else tx.subcategory = PAY_ASK;
    }

    // 내 다른 계좌로 보내서 내는 고정지출 (예: 한화생명·여행 적립): settings.selfFixed 에 적은 항목과 금액이 같으면 고정지출로 기록
    const selfFixed = (profile.settings.selfFixed || []).filter(Boolean);
    const selfHit = p.isSelfTransfer && !p.isSafebox && p.kind === '출금' && Array.isArray(fixedList)
      ? fixedList.find(f => f.is_active !== false && selfFixed.includes(f.name) && Number(f.amount) === p.amount) : null;
    if (selfHit) Object.assign(tx, { type: '지출', category: selfHit.category || category, payment: '계좌이체', is_fixed: true, memo: `${selfHit.name} (내 계좌로 이체)${p.time ? ' · ' + p.time : ''}` });

    if (req.query?.dryRun) return res.status(200).json({ ok: true, dryRun: true, parsed: p, transaction: tx });
    if (salaryLearn) await rememberSalaryName(base, me, salaryLearn, tx.source && !/카드$|페이$|^토스$/.test(tx.source) ? tx.source : '');

    const q = s => encodeURIComponent(s);

    // 문자에 찍힌 잔액으로 통장 잔액을 맞춥니다 (실패해도 기록은 계속)
    const synced = await syncBalances(base, p, me, profile).catch(() => []);
    const syncMsg = synced.length ? ` · ${synced.join(', ')}` : '';

    // 신용카드 카드값: 결제할 때마다 카드 문자로 이미 기록되니, 통장에서 빠지는 카드값은 건너뜁니다
    const cardBills = (profile.settings.cardBills || []).filter(Boolean);
    // 카드사가 보내는 '카드대금 ○○원이 출금/납부되었습니다' 안내도 같은 카드값이라 건너뜀 (입금처럼 보여도)
    const billNotice = cardBills.some(c => text.includes(c)) && /대금|청구|납부/.test(text);
    const genericBill = p.type === '지출' && p.payment === '계좌이체' && cardBillName(p.merchant);   // 등록 이름과 달라도 '○○카드'·'카드대금' 출금이면
    if (billNotice || (p.type === '지출' && cardBills.some(c => p.merchant.includes(c))) || genericBill) {
      // 기록은 안 하지만 언제 얼마 빠져나갔는지는 카드에 적어 둠 (settings.billPaid { 카드사: [{ date, amount }] })
      const name = cardBills.find(c => text.includes(c)) || (genericBill && genericBill !== '카드' ? genericBill : '');
      // 카드 화면에서 '통장에 찍히는 카드값'으로 고른 이름이면 그 카드의 카드사로 (화면의 지난 결제와 같은 이름)
      const own = Object.entries(profile.settings.cards || {}).find(([, c]) => c && (c.billNames || []).some(n => n && (text.includes(n) || p.merchant.includes(n))));
      const ownIss = own ? (own[1].issuer || (/^(.*?)(?: 체크)?(?: \((\d{4})\))?$/.exec(own[0]) || [])[1] || own[0]) : '';
      const issuer = ownIss || instOf(name) || name;
      let noted = false;
      if (issuer && p.amount && (!billNotice || p.type === '지출' || billPaidText(text))) noted = await noteBillPaid(base, me, issuer, p.date, p.amount).catch(() => false);
      return res.status(200).json({ ok: true, ignored: true, billPaid: noted ? { issuer, date: p.date, amount: p.amount } : null, message: `카드값 출금 ${won(p.amount)} · 결제마다 이미 기록돼서 건너뜀${noted ? ` · ${issuer} 카드값 빠져나간 날로 적어 둠` : ''}${syncMsg}` });
    }

    // 충전 환불: 페이(하나머니·카카오페이 등)에 충전했다가 남은 돈을 내 통장으로 돌려받으면 내 이름으로 입금됨
    //  → 24시간 안에 나간 '충전' 지출의 90~100% 금액이면 그 충전에서 빼는 정산으로 기록
    let refundOf = null;
    if (p.isSelfTransfer && !p.isSafebox && p.kind === '입금') {
      const since = new Date(Date.parse(p.date) - 86400e3).toISOString().slice(0, 10);
      const rr = await fetch(`${base}/transactions?select=id,date,type,amount,memo,is_fixed,subcategory${mine}&date=gte.${since}&date=lte.${p.date}&order=date.desc,id.desc`, { headers: headers() });
      const recent = await rr.json().catch(() => []);
      if (Array.isArray(recent)) {
        const at = Date.parse(`${p.date}T${p.time || '23:59'}:00Z`);
        const timeOf = t => { const m = / · (\d{2}):(\d{2})/.exec(t.memo || ''); return m ? `${m[1]}:${m[2]}` : '00:00'; };
        const back = id => recent.filter(t => t.subcategory === `정산:${id}`).reduce((a, t) => a + Number(t.amount), 0);
        refundOf = recent.find(t => {
          if (t.type !== '지출' || t.is_fixed || !/충전/.test(t.memo || '')) return false;
          const when = Date.parse(`${t.date}T${timeOf(t)}:00Z`), left = Number(t.amount) - back(t.id);
          return when <= at && at - when <= 86400e3 && p.amount <= left && p.amount >= Number(t.amount) * 0.9;
        }) || null;
      }
      if (refundOf) Object.assign(tx, { type: '수입', category: SETTLE_CAT, subcategory: `정산:${refundOf.id}`, payment: tx.payment, memo: `충전 환불 (${p.merchant})${p.time ? ' · ' + p.time : ''}`,
        settleNote: `${String(refundOf.memo).split(' · ')[0]} ${won(Number(refundOf.amount))}에서 돌려받음 → 내 몫 ${won(Number(refundOf.amount) - p.amount)}` });
    }

    // 미리 옮겨두기: 고정지출 낼 통장으로 월말에 미리 보내는 돈 (settings.preTransfer { fromBank, toBank, names })
    //  보내는 통장의 출금, 받는 통장의 입금 모두 '받는 분 표시'가 names 중 하나면 기록하지 않음. 실제 고정지출은 받는 통장에서 나갈 때 기록됨
    const pre = profile.settings.preTransfer;
    const preNames = (pre && pre.names || []).map(norm);
    const isPre = preNames.includes(norm(p.merchant))
      && ((p.kind === '출금' && (!pre.fromBank || p.bank === pre.fromBank)) || (p.kind === '입금' && (!pre.toBank || p.bank === pre.toBank)));
    if (isPre) return res.status(200).json({ ok: true, ignored: true, message: `미리 옮겨두기 ${won(p.amount)} (${p.merchant}) · 기록 안 함${syncMsg}` });

    // 내 계좌끼리 옮긴 돈으로 등록한 이름 (앱에서 '내 계좌끼리 옮긴 돈'으로 기억): 기록하지 않음
    const moveNames = (profile.settings.moveNames || []).map(norm);
    if (!refundOf && moveNames.includes(norm(p.merchant))) return res.status(200).json({ ok: true, ignored: true, message: `내 계좌 이동 ${won(p.amount)} (${p.merchant}) · 기록 안 함${syncMsg}` });

    // 내 계좌끼리 옮긴 돈은 수입/지출이 아니므로 기록하지 않습니다.
    //  세이프박스(같은 통장 안)는 그대로 건너뛰고, 다른 계좌로 옮긴 돈은 '내 계좌 이동'으로 남겨요 (쓴 돈·들어온 돈에는 안 셈)
    //  보낸 쪽(출금)과 받은 쪽(입금) 알림이 둘 다 오면 한 줄로 합쳐 '토스뱅크 → 카카오뱅크'
    if (p.isSelfTransfer && !selfHit && !refundOf && p.isSafebox) {
      return res.status(200).json({ ok: true, ignored: true, message: `${p.kind === '출금' ? '세이프박스에 넣음' : '세이프박스에서 꺼냄'} ${won(p.amount)} · 기록 안 함${syncMsg}` });
    }
    if (p.isSelfTransfer && !selfHit && !refundOf) {
      const MOVE = '내 계좌 이동', bank = tx.source || p.bank || '', out = p.kind === '출금';
      const k = new Date(Date.now() + 9 * 3600e3), nowHM = `${String(k.getUTCHours()).padStart(2, '0')}:${String(k.getUTCMinutes()).padStart(2, '0')}`;
      const hm = memoTime(tx.memo) || (tx.date === k.toISOString().slice(0, 10) ? nowHM : null), at = minutesOf(tx.date, hm);
      const from = new Date(Date.parse(p.date) - 86400e3).toISOString().slice(0, 10), to = new Date(Date.parse(p.date) + 86400e3).toISOString().slice(0, 10);
      const mr = await fetch(`${base}/transactions?select=id,date,type,memo,source,subcategory${mine}&amount=eq.${tx.amount}&date=gte.${from}&date=lte.${to}&order=id.desc`, { headers: headers() }).catch(() => null);
      const moves = (mr && mr.ok ? await mr.json().catch(() => []) : []).filter(t => t.subcategory === MOVE || (NO_NAME.test(String(t.memo || '').split(' · ')[0]) && !t.subcategory) || /^정산:/.test(t.subcategory || '') && NO_NAME.test(String(t.memo || '').split(' · ')[0]));
      const near = (t, m) => at != null && Math.abs((minutesOf(t.date, memoTime(t.memo)) ?? 1e9) - at) <= m;
      const arrow = t => String(t.memo || '').split(' · ')[0].split(' → ');
      // 같은 쪽 알림이 또 옴 (문자 + 앱 알림): 한 번만
      const same = Array.isArray(moves) && moves.find(t => t.subcategory === MOVE && t.type === tx.type && near(t, 3));
      if (same) return res.status(200).json({ ok: true, duplicate: true, id: same.id, message: `이미 기록됨: 내 계좌 이동 ${won(p.amount)}` });
      // 반대쪽이 먼저 기록돼 있으면 그 줄에 이어 붙임
      const pair = Array.isArray(moves) && moves.find(t => t.type !== tx.type && near(t, 10) && (!bank || !t.source || t.source !== bank));
      if (pair) {
        // 양쪽 알림(출금·입금)이 다 와서 두 은행을 알 때만 'A → B'. 한쪽을 모르면 아는 쪽 이름만
        const tm = memoTime(pair.memo), a = out ? bank : pair.source, b = out ? pair.source : bank;
        const name = a && b ? `${a} → ${b}` : a ? `${a} 출금` : b ? `${b} 입금` : '내 계좌 이동';
        await fetch(`${base}/transactions?id=eq.${pair.id}`, { method: 'PATCH', headers: headers(), body: JSON.stringify({ memo: tm ? `${name} · ${tm}` : name, subcategory: MOVE, category: '이체', is_fixed: false }) });
        return res.status(200).json({ ok: true, merged: pair.id, message: `내 계좌 이동 ${won(p.amount)}: ${name}` });
      }
      // 한쪽 알림만 왔을 때는 어디서(어디로) 옮겼는지 모르니 이 통장 이름만 ('토스뱅크 출금' / '카카오뱅크 입금')
      const name = bank ? `${bank} ${out ? '출금' : '입금'}` : '내 계좌 이동';
      Object.assign(tx, { subcategory: MOVE, memo: hm ? `${name} · ${hm}` : name, is_fixed: false, category: '이체', payment: '계좌이체', card: null });
    }
    // 이름이 가려진 입금·출금('**** → 내 토스뱅크 통장'): 10분 안에 같은 금액이 내 다른 계좌에서 반대로 움직였으면 내 계좌 이동으로 합침
    if (!p.isSelfTransfer && !selfHit && !refundOf && !p.isCardSms && NO_NAME.test(String(p.merchant || '').trim())) {
      const MOVE = '내 계좌 이동', bank = tx.source || p.bank || '', out = tx.type === '지출';
      const k = new Date(Date.now() + 9 * 3600e3), nowHM = `${String(k.getUTCHours()).padStart(2, '0')}:${String(k.getUTCMinutes()).padStart(2, '0')}`;
      const hm = memoTime(tx.memo) || (tx.date === k.toISOString().slice(0, 10) ? nowHM : null), at = minutesOf(tx.date, hm);
      const from = new Date(Date.parse(p.date) - 86400e3).toISOString().slice(0, 10), to = new Date(Date.parse(p.date) + 86400e3).toISOString().slice(0, 10);
      const mr = await fetch(`${base}/transactions?select=id,date,type,memo,source,subcategory,payment${mine}&amount=eq.${tx.amount}&type=eq.${enc(out ? '수입' : '지출')}&date=gte.${from}&date=lte.${to}&order=id.desc`, { headers: headers() }).catch(() => null);
      const opp = mr && mr.ok ? await mr.json().catch(() => []) : [];
      const pair = Array.isArray(opp) && at != null ? opp.find(t => Math.abs((minutesOf(t.date, memoTime(t.memo)) ?? 1e9) - at) <= 10 && (!bank || t.source !== bank)
        && (t.subcategory === MOVE || (!t.subcategory && (t.payment === '계좌이체' || /페이$|^토스$/.test(t.payment || ''))))) : null;
      if (pair) {
        const tm = memoTime(pair.memo), a = out ? bank : pair.source, b = out ? pair.source : bank;
        const name = a && b ? `${a} → ${b}` : a ? `${a} 출금` : b ? `${b} 입금` : '내 계좌 이동';
        await fetch(`${base}/transactions?id=eq.${pair.id}`, { method: 'PATCH', headers: headers(), body: JSON.stringify({ memo: tm ? `${name} · ${tm}` : name, subcategory: MOVE, category: '이체', is_fixed: false }) });
        return res.status(200).json({ ok: true, merged: pair.id, message: `내 계좌 이동 ${won(p.amount)}: ${name}` });
      }
    }

    // 결제 취소: 같은 가맹점·금액의 최근 지출을 지웁니다.
    if (p.isCancel) {
      const fr = await fetch(`${base}/transactions?type=eq.${q('지출')}${mine}&amount=eq.${p.amount}&memo=like.${q(p.merchant + '*')}&order=date.desc&limit=1`, { headers: headers() });
      const found = await fr.json();
      if (Array.isArray(found) && found[0]) {
        await fetch(`${base}/transactions?id=eq.${found[0].id}`, { method: 'DELETE', headers: headers() });
        return res.status(200).json({ ok: true, cancelled: found[0].id, message: `취소 반영: ${p.merchant} ${won(p.amount)} 삭제` });
      }
      return res.status(200).json({ ok: true, ignored: true, message: `취소 문자지만 원래 결제를 못 찾았어요: ${p.merchant} ${won(p.amount)}` });
    }

    // 고정지출 환급: settings.fixedRefunds [{ from: '삼성전자', fixed: '대출이자' }] — 회사가 대출이자 일부를 돌려주는 경우
    const refund = !refundOf && p.type === '수입' && !['월급', '급여'].includes(tx.category)
      ? (profile.settings.fixedRefunds || []).find(x => x && x.from && x.fixed && p.merchant.includes(x.from)) : null;
    if (refund) {
      const since = new Date(Date.parse(p.date) - 62 * 86400e3).toISOString().slice(0, 10);
      const rr = await fetch(`${base}/transactions?select=id,amount,memo,date${mine}&type=eq.${q('지출')}&is_fixed=eq.true&memo=like.${q('*' + refund.fixed + '*')}&date=gte.${since}&date=lte.${p.date}&order=date.desc&limit=1`, { headers: headers() });
      const hit = (await rr.json().catch(() => []))[0];
      if (hit && Number(hit.amount) >= p.amount) {
        tx.category = SETTLE_CAT; tx.subcategory = `정산:${hit.id}`;
        tx.settleNote = `${refund.fixed} ${won(Number(hit.amount))}에서 돌려받음 → 내 몫 ${won(Number(hit.amount) - p.amount)}`;
      }
    }

    // 더치페이 정산: 사람 이름으로 들어온 돈이 최근 내 결제와 맞으면 그 결제에서 뺍니다
    if (!refund && !refundOf && p.type === '수입' && /^[가-힣]{2,4}$/.test(p.merchant) && !NO_NAME.test(p.merchant) && !['월급', '급여'].includes(tx.category)) {
      const since = new Date(Date.parse(p.date) - 86400e3).toISOString().slice(0, 10);
      const rr = await fetch(`${base}/transactions?select=id,date,type,category,amount,memo,is_fixed,subcategory,payment${mine}&date=gte.${since}&date=lte.${p.date}`, { headers: headers() });
      const recent = await rr.json().catch(() => []);
      const target = Array.isArray(recent) ? findSettleTarget({ date: p.date, time: p.time, amount: p.amount }, recent) : null;
      if (target) {
        const already = recent.filter(t => t.subcategory === `정산:${target.id}`).reduce((a, t) => a + Number(t.amount), 0);
        tx.category = SETTLE_CAT; tx.subcategory = `정산:${target.id}`;
        tx.settleNote = `${String(target.memo || '').split(' · ')[0]} ${won(Number(target.amount))} → 내 몫 ${won(Number(target.amount) - already - p.amount)}`;
      }
    }
    const settleNote = tx.settleNote; delete tx.settleNote;

    // 페이 자동충전: 충전(은행 출금)과 페이 결제가 둘 다 오면 결제만 남김
    let chargeNote = '';
    if (tx.type === '지출' && !tx.subcategory) {
      const from = new Date(Date.parse(p.date) - 86400e3).toISOString().slice(0, 10), to = new Date(Date.parse(p.date) + 86400e3).toISOString().slice(0, 10);
      const rr = await fetch(`${base}/transactions?select=id,date,type,amount,memo,payment,is_fixed${mine}&type=eq.${q('지출')}&date=gte.${from}&date=lte.${to}`, { headers: headers() });
      const pair = findChargePair(tx, await rr.json().catch(() => []) || []);
      if (pair && pair.role === 'charge') {
        return res.status(200).json({ ok: true, ignored: true, message: `${pair.brand} 충전 ${won(p.amount)} · ${pair.brand} 결제로 이미 기록돼서 건너뜀${syncMsg}` });
      }
      if (pair && pair.role === 'payment') {
        await fetch(`${base}/transactions?id=eq.${pair.other.id}`, { method: 'DELETE', headers: headers() });
        chargeNote = ` · ${pair.brand} 충전 ${won(Number(pair.other.amount))} 기록은 지움`;
      }
    }

    // 같은 거래가 문자와 앱 알림으로 둘 다 오면 (은행이 둘 다 보내는 경우) 한 번만: 3분 안, 같은 금액·종류, 받은 경로가 다를 때
    {
      const from = new Date(Date.parse(p.date) - 86400e3).toISOString().slice(0, 10), to = new Date(Date.parse(p.date) + 86400e3).toISOString().slice(0, 10);
      const rr = await fetch(`${base}/transactions?select=id,date,memo,via,card,source${mine}&type=eq.${q(tx.type)}&amount=eq.${tx.amount}&date=gte.${from}&date=lte.${to}`, { headers: headers() });
      const same = rr.ok ? await rr.json().catch(() => []) : [];   // 칸이 아직 없으면 (SQL 실행 전) 건너뜀
      // 알림에 시각이 없으면 받은 지금 시각으로 (알림은 거래 직후에 오니까)
      const k = new Date(Date.now() + 9 * 3600e3), nowHM = `${String(k.getUTCHours()).padStart(2, '0')}:${String(k.getUTCMinutes()).padStart(2, '0')}`;
      const at = minutesOf(tx.date, memoTime(tx.memo) || (tx.date === k.toISOString().slice(0, 10) ? nowHM : null));
      // 같은 경로(앱 알림 둘: 은행 앱 + 카카오톡 알림톡 등)로 두 번 와도 같은 가게·같은 카드면 같은 거래
      const nm = x => String(x || '').split(' · ')[0].replace(/[\s()]/g, '').toLowerCase();
      const sameShop = t => nm(t.memo) && nm(t.memo) === nm(tx.memo), sameCard = t => t.card && tx.card && t.card === tx.card;
      const twin = Array.isArray(same) && at != null ? same.find(t => (t.via && t.via !== via || sameShop(t) || sameCard(t)) && Math.abs((minutesOf(t.date, memoTime(t.memo)) ?? 1e9) - at) <= 3) : null;
      if (twin) {
        // 먼저 온 쪽이 가게 이름을 못 찾았으면 이번 이름으로 채움
        const fix = {};
        if (WEAK_MERCHANT.test(String(twin.memo || '').split(' · ')[0]) && !WEAK_MERCHANT.test(p.merchant)) fix.memo = tx.memo;
        if (!twin.card && tx.card) fix.card = tx.card;
        if (!twin.source && tx.source) fix.source = tx.source;
        if (Object.keys(fix).length) await fetch(`${base}/transactions?id=eq.${twin.id}`, { method: 'PATCH', headers: headers(), body: JSON.stringify(fix) });
        return res.status(200).json({ ok: true, duplicate: true, id: twin.id, message: `이미 기록됨 (${({ sms: '문자', push: '앱 알림', applepay: 'Apple Pay' })[twin.via] || '다른 알림'}로 먼저 옴): ${p.merchant} ${won(p.amount)}` });
      }
    }

    // 같은 문자를 두 번 보내도 한 번만 저장합니다.
    // 단, 아이폰 문자에 잔액이 찍혀 있으면 같은 분에 같은 금액을 여러 번 결제한 것(인형뽑기 등)이라 따로 기록
    const dr = p.balance != null && !fromApp ? { json: async () => [] } : await fetch(`${base}/transactions?select=id${mine}&date=eq.${p.date}&type=eq.${q(p.type)}&amount=eq.${p.amount}&${(p.time && !p.timeGuessed) || tx.memo === shown ? `memo=eq.${q(tx.memo)}` : `memo=like.${q(shown.replace(/[*%]/g, ''))}*`}&limit=1`, { headers: headers() });
    const dup = await dr.json();
    if (Array.isArray(dup) && dup[0]) {
      return res.status(200).json({ ok: true, duplicate: true, id: dup[0].id, message: `이미 기록됨: ${p.merchant} ${won(p.amount)}` });
    }

    let ir = await fetch(`${base}/transactions`, { method: 'POST', headers: headers(), body: JSON.stringify(tx) });
    let saved = await ir.json();
    if (!ir.ok && /card|source|via/.test(String(saved?.message || ''))) {   // 새 칸이 아직 없으면 빼고 저장
      const { card, source, via: v, ...rest } = tx;
      ir = await fetch(`${base}/transactions`, { method: 'POST', headers: headers(), body: JSON.stringify(rest) });
      saved = await ir.json();
    }
    if (!ir.ok) return res.status(502).json({ ok: false, message: `저장 실패: ${saved?.message || ir.status}`, detail: saved });
    const sign = p.type === '수입' ? '+' : '-';
    if (settleNote) return res.status(201).json({ ok: true, id: saved?.[0]?.id, transaction: tx, message: `정산 +${won(p.amount)} (${p.merchant}) · ${settleNote}${syncMsg}` });
    return res.status(201).json({ ok: true, id: saved?.[0]?.id, transaction: tx, message: `${tx.is_fixed ? '고정 ' : ''}${selfHit ? selfHit.name : category} ${sign}${won(p.amount)} (${p.merchant})${chargeNote}${syncMsg}` });
  } catch (e) {
    return res.status(500).json({ ok: false, message: `서버 오류: ${e.message}` });
  }
}
