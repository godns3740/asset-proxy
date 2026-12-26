import Anthropic from '@anthropic-ai/sdk';
import { requireAuth } from './_auth.js';
import { getQuota, charge, unitsOf, noTokens, AI_WEEKLY } from './_ai.js';
import { pickCategory, parseSms } from './_sms-parse.js';
import { recordMissed } from './_support.js';
import { matchFixed } from './sms.js';
import { cardBillName } from './_inst.js';

// 캡처(스크린샷) 한 장을 읽어 거래내역 또는 자산 목록으로 돌려줍니다. 저장은 하지 않아요 (앱에서 확인 후 저장).
// POST /api/scan  { kind: 'tx' | 'assets' | 'sms', image: base64(JPEG/PNG), mediaType, hint? }
// kind 'sms': 결제 문자·알림 캡처 → 문자마다 우리 해석기로 읽히는지 확인. 못 읽으면 (번호를 가려) 운영자에게 공유
// 이미지는 Claude API 로만 보내고 서버에 남기지 않습니다.
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const headers = () => ({ apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` });
const enc = encodeURIComponent;
// 비용 때문에 가장 싼 모델(Haiku)로 읽어요. 화면·알림 글자를 옮겨 적는 일이라 충분해요
const MODEL = 'claude-haiku-5-5';

const TX_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['source', 'items'],
  properties: {
    source: { type: 'string', description: '은행·카드사·앱 이름 (예: 새마을금고, 현대카드, 카카오뱅크, 토스). 모르면 빈 문자열' },
    items: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['date', 'date_guessed', 'time', 'kind', 'merchant', 'amount', 'balance', 'method'],
        properties: {
          date: { type: 'string', description: 'YYYY-MM-DD' },
          date_guessed: { type: 'boolean', description: '이 거래 위에 날짜 머리글이 화면에 없어서 날짜를 추정했으면 true' },
          time: { type: 'string', description: 'HH:MM, 화면에 없으면 빈 문자열' },
          kind: { type: 'string', enum: ['입금', '출금', '결제', '취소'] },
          merchant: { type: 'string', description: '가맹점·상대방 이름. 보조 설명(예: 네이버페이 아래 작은 글씨 가게명)이 있으면 "네이버페이 (가게명)" 형태' },
          amount: { type: 'integer', description: '원 단위 양수' },
          balance: { anyOf: [{ type: 'integer' }, { type: 'null' }], description: '거래 후 잔액. 없으면 null' },
          method: { type: 'string', description: '화면에 보이는 거래 방식 (카드, 스마트뱅킹, 오픈, CMS, 지로, 타행, 일시불, 할부 등). 없으면 빈 문자열' },
        },
      },
    },
  },
};
// 쓰는 은행·카드를 알면 그중에서만 고르게 해요 (작은 모델이 비슷한 다른 은행으로 잘못 고르지 않게)
function txSchema(banks) {
  if (!banks.length) return TX_SCHEMA;
  return { ...TX_SCHEMA, properties: { ...TX_SCHEMA.properties, source: { type: 'string', enum: [...banks, ''], description: '어느 은행·카드 앱 화면인지. 목록에서만 골라요. 확실하지 않으면 빈 문자열' } } };
}
const SMS_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['messages'],
  properties: {
    messages: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['app', 'text'],
        properties: {
          app: { type: 'string', description: '보낸 곳 (은행·카드사·앱 이름 또는 발신 번호). 모르면 빈 문자열' },
          text: { type: 'string', description: '말풍선(알림) 하나의 본문 글자 그대로, 줄바꿈 포함' },
        },
      },
    },
  },
};
const ASSET_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['accounts', 'stocks'],
  properties: {
    accounts: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['institution', 'name', 'kind', 'amount', 'excluded'],
        properties: {
          institution: { type: 'string', description: '은행·증권사 이름. 로고만 있으면 추정, 모르면 빈 문자열' },
          name: { type: 'string', description: '계좌·상품 이름 (화면 그대로)' },
          kind: { type: 'string', enum: ['입출금', '예금', '적금', '청약', '투자', '연금', '모임통장', '기타'] },
          amount: { type: 'integer', description: '잔액(원)' },
          excluded: { type: 'boolean', description: '화면에서 "합계에 포함되지 않아요" 등 합계 제외로 표시된 계좌면 true' },
        },
      },
    },
    stocks: {
      type: 'array', description: '종목별 보유 내역 (주식·ETF). 종목 목록이 안 보이면 빈 배열',
      items: {
        type: 'object', additionalProperties: false, required: ['name', 'ticker', 'market', 'value_krw', 'value_usd', 'qty', 'price', 'price_currency', 'avg_price', 'pnl'],
        properties: {
          name: { type: 'string', description: '종목 이름 (화면 그대로)' },
          ticker: { type: 'string', description: '국내는 6자리 종목코드(예: 005930), 미국은 티커(예: NVDA). 확실하지 않으면 빈 문자열' },
          market: { type: 'string', enum: ['KR', 'US', ''] },
          value_krw: { type: 'integer', description: '평가금액(원). 원화로 안 보이면 0' },
          value_usd: { type: 'number', description: '평가금액(달러). 달러로 안 보이면 0' },
          qty: { type: 'number', description: '보유 수량(주). 화면에 없으면 0' },
          price: { type: 'number', description: '1주 현재가. 화면에 없으면 0' },
          price_currency: { type: 'string', enum: ['KRW', 'USD', ''] },
          avg_price: { type: 'number', description: '평균단가·매입단가 (1주). 화면에 없으면 0' },
          pnl: { type: 'integer', description: '평가손익(원, 손해면 음수). 화면에 없으면 0' },
        },
      },
    },
  },
};

function prompt(kind, hint, today, banks = []) {
  if (kind === 'sms') return `이 휴대폰 캡처는 은행·카드 결제 문자(또는 앱 알림) 화면이에요. 돈이 오간 문자·알림을 하나씩 빠짐없이 적어 주세요.
- text 에는 말풍선(알림) 하나의 본문을 화면 글자 그대로, 줄바꿈도 그대로 적어요. 고치거나 요약하지 말아요.
- 광고, 인증번호, 대화 문자처럼 돈이 오간 내용이 아니면 빼요.
- 화면 끝에 잘려서 본문이 다 보이지 않는 말풍선은 빼요.`;
  if (kind === 'assets') return `이 휴대폰 캡처는 금융 앱의 계좌·자산 목록이에요. 보이는 계좌를 빠짐없이 순서대로 적어 주세요.
- 합계 줄(예: "입출금 1,619,022원")은 계좌가 아니니 빼요. 0원 계좌도 적어요.
- 계좌번호 전체나 개인 이름은 name 에 넣지 말아요.
- 화면 위아래 끝이나 떠 있는 버튼에 가려 계좌 이름이나 금액이 다 보이지 않으면 빼요.
- 주식·ETF 종목이 하나씩 보이면(예: 토스증권 "내 주식", 증권 앱 잔고) 종목마다 stocks 에 적어요. 이때 그 종목들을 합친 증권 계좌 총액은 accounts 에 넣지 말아요 (겹치니까). 예수금·현금은 accounts 에 따로 적어요.
- 종목의 ticker 는 이름으로 알 수 있으면 적고(국내 6자리 코드, 국내 ETF 도 6자리 코드, 미국 티커), 확실하지 않으면 비워요. 수량·현재가는 화면에 보일 때만 적어요. 평가금액에서 수량을 계산하지 말아요.
- 증권 앱 잔고 화면: 보유수량·잔고수량·매도가능(수량)은 qty, 평균단가·매입단가는 avg_price, 평가손익은 pnl 이에요. 평균단가는 현재가(price)가 아니에요.
- 종목별 평가금액이 안 보여도, 종목이 하나뿐이면 '총평가금액'(주식 평가금액 합계)을 그 종목의 value_krw 로 써요. 추정자산·예탁자산 총액은 예수금이 섞여 있으니 쓰지 말아요.
- 예수금(D+2 예수금 등)은 accounts 에 kind '투자', name '예수금' 으로 적어요. 계좌 종류(ISA·연금 등)가 보이면 name 앞에 붙여요 (예: 'ISA 예수금'). 계좌번호·이름은 빼요.`;
  return `이 휴대폰 캡처는 은행·카드 앱의 거래내역 화면이에요. 오늘은 ${today}예요. 보이는 거래를 빠짐없이 화면 순서대로 적어 주세요.
- 날짜 머리글(예: "2026.10.21", "26. 11. 10 (화)")이 그 아래 거래들의 날짜예요. 연도가 없으면 오늘 기준으로 가장 최근 과거 연도로 정해요.
- 화면 맨 위가 날짜 머리글 없이 시작하면, 그 거래들은 앞 화면에서 이어지는 거래예요.${hint ? ` 그 거래들의 날짜는 앞 화면의 마지막 날짜인 ${hint}예요 (date_guessed 는 false).` : ' 그 날짜는 이 화면만으로는 알 수 없어요. 아래쪽 머리글 날짜를 그대로 쓰지 말고, 목록이 최신순이면 그 머리글보다 하루 뒤 날짜를 넣고 date_guessed 를 true 로 해요.'}
- 위아래로 잘려서 금액이나 이름이 다 보이지 않는 거래는 빼요.
- 명세서 맨 위 총액, 적립 예정, "분할결제 신청하기" 같은 안내는 거래가 아니에요.
- 입금(파란 글씨, + 표시)은 "입금", 빠져나간 돈은 "출금", 카드 명세서의 사용 내역은 "결제", 취소는 "취소"예요.
- source 는 어느 은행·카드 앱 화면인지예요. 화면에 이름이 없어도 계좌 이름, 로고, 앱 고유의 색과 화면 구성(예: 카카오뱅크는 노란색, 토스뱅크는 파란색과 흰 화면, 신한 SOL은 파란색)으로 판단해요.${banks.length ? ` 이 사람이 쓰는 곳은 ${banks.join(', ')} 뿐이에요. 이 중에서만 고르고, 확실하지 않으면 빈 문자열로 둬요 (나중에 사람이 골라요).` : ' 정말 알 수 없을 때만 빈 문자열이에요.'}`;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-app-token');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (!(await requireAuth(req, res))) return;
  if (req.method !== 'POST') return res.status(405).json({ message: 'POST로 보내 주세요' });
  if (!process.env.ANTHROPIC_API_KEY) return res.status(500).json({ message: '서버에 ANTHROPIC_API_KEY 가 설정되지 않았어요 (Vercel 환경변수)' });
  const action = (req.query && req.query.action) || '';
  if (action === 'queue') return queueShot(req, res);
  if (action === 'poll') return pollJob(req, res);
  if (action === 'done') return doneJob(req, res);
  return readOne(req, res);
}

// ─── 서버에서 읽기 (앱을 나가도 계속 읽어요) ───────────────────
// 앱이 사진 한 장(조각 최대 4개)을 보내면 바로 202로 답하고, 응답 뒤에 서버가 조각을 차례로 읽어
// 결과를 app_tokens(kind 'scan')에 남겨요. 앱은 poll 로 결과를 받아 가고, 다 받으면 done 으로 지워요.
// 이미지는 Claude API 로만 보내고 저장하지 않아요 (결과 글자만 잠깐 남겼다가 지움).
const JOB_RE = /^[a-z0-9]{8,40}$/;
const scanKey = (job, part) => `scan:${job}:${part}`;
const dbFetch = (path, init = {}) => fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: { ...headers(), 'Content-Type': 'application/json', Prefer: 'return=minimal', ...(init.headers || {}) } });
// 응답을 보낸 뒤 서버가 계속 일하게 (Vercel). 없으면 응답 전에 다 하고 답해요
async function later(fn) {
  try { const { waitUntil } = await import('@vercel/functions'); waitUntil(fn()); return true; } catch (e) { return false; }
}
// 다른 함수(readOne)를 그대로 쓰려고 만든 가짜 응답
function fakeRes() {
  const r = { code: 200, body: null, headers: {} };
  r.setHeader = () => r; r.status = c => { r.code = c; return r; }; r.json = b => { r.body = b; return r; }; r.end = () => r;
  return r;
}
async function queueShot(req, res) {
  const { job, part, shot, slices, kind = 'tx', mediaType = 'image/jpeg', cats, banks } = req.body || {};
  if (!JOB_RE.test(String(job || '')) || !Number.isInteger(part) || part < 0 || part > 999) return res.status(400).json({ message: '잘못된 요청이에요' });
  if (!Array.isArray(slices) || !slices.length || slices.length > 4 || slices.some(x => typeof x !== 'string')) return res.status(400).json({ message: '사진 조각이 없어요' });
  if (kind !== 'tx') return res.status(400).json({ message: '거래내역만 서버에서 읽어요' });
  const q0 = await getQuota(req.owner);
  if (q0.credits <= 0 && q0.used >= AI_WEEKLY + 200_000) return res.status(402).json(noTokens(q0));
  const key = scanKey(job, part), owner = req.owner;
  const put = label => dbFetch(`app_tokens?on_conflict=token_hash`, { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ token_hash: key, owner, kind: 'scan', label: JSON.stringify(label) }) });
  await put({ shot, part, n: slices.length, status: 'run' });
  const work = async () => {
    const out = { shot, part, n: slices.length, status: 'done', items: [], sources: [], fail: 0, err: '' };
    let hint = '';
    for (const image of slices) {
      const r = fakeRes();
      try { await readOne({ ...req, queued: true, body: { kind, image, mediaType, hint, cats, banks } }, r); }
      catch (e) { r.code = 500; r.body = { message: e.message }; }
      if (r.code === 200 && r.body) {
        out.items.push(...(r.body.items || [])); out.sources.push(r.body.source || '');
        if (r.body.items && r.body.items.length) hint = r.body.items[r.body.items.length - 1].date;
      } else { out.fail++; out.err = (r.body && r.body.message) || `HTTP ${r.code}`; if (r.code === 402) { out.need = true; break; } }
    }
    await put(out).catch(() => {});
    // 하루 넘은 읽기 결과는 지워요 (앱이 done 을 못 보냈을 때)
    if (Math.random() < 0.1) await dbFetch(`app_tokens?kind=eq.scan&created_at=lt.${enc(new Date(Date.now() - 86400e3).toISOString())}`, { method: 'DELETE' }).catch(() => {});
  };
  if (await later(work)) return res.status(202).json({ ok: true, queued: true });
  await work(); return res.status(200).json({ ok: true, queued: false });
}
async function pollJob(req, res) {
  const { job } = req.body || {};
  if (!JOB_RE.test(String(job || ''))) return res.status(400).json({ message: '잘못된 요청이에요' });
  const r = await dbFetch(`app_tokens?select=label&kind=eq.scan&owner=eq.${enc(req.owner)}&token_hash=like.${enc(`scan:${job}:*`)}`, { headers: { Prefer: '' } });
  const rows = await r.json().catch(() => []);
  const parts = (Array.isArray(rows) ? rows : []).map(x => { try { return JSON.parse(x.label); } catch (e) { return null; } }).filter(Boolean);
  return res.status(200).json({ ok: true, parts });
}
async function doneJob(req, res) {
  const { job } = req.body || {};
  if (!JOB_RE.test(String(job || ''))) return res.status(400).json({ message: '잘못된 요청이에요' });
  await dbFetch(`app_tokens?kind=eq.scan&owner=eq.${enc(req.owner)}&token_hash=like.${enc(`scan:${job}:*`)}`, { method: 'DELETE' }).catch(() => {});
  return res.status(200).json({ ok: true });
}

// 캡처 한 조각 읽기
async function readOne(req, res) {
  const { kind = 'tx', image, mediaType = 'image/jpeg', hint = '', cats: draftCats, banks: bankHint } = req.body || {};
  const banks = Array.isArray(bankHint) ? bankHint.filter(b => typeof b === 'string' && /^[0-9A-Za-z가-힣 ]{2,12}$/.test(b)).slice(0, 12) : [];
  if (!image || typeof image !== 'string') return res.status(400).json({ message: '이미지가 없어요' });
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mediaType)) return res.status(400).json({ message: 'JPEG·PNG 이미지만 읽을 수 있어요' });
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  // 긴 캡처는 여러 조각으로 나눠 읽으니, 시작한 읽기는 끝까지 되게 한 주 무료보다 20만 토큰까지는 더 허용 (앱이 시작 전에 남은 토큰을 확인해요)
  const q0 = await getQuota(req.owner);
  if (q0.credits <= 0 && q0.used >= AI_WEEKLY + 200_000) return res.status(402).json(noTokens(q0));

  try {
    const client = new Anthropic({ maxRetries: req.queued ? 5 : 2 });   // 서버에서 읽을 땐 몰려도 기다렸다 다시
    // 빠른 모드(같은 모델을 더 빠르게, 비용 2배)는 비용 때문에 꺼 뒀어요. 다시 쓰려면 true 로
    const fast = false;
    const params = {
      model: MODEL,
      max_tokens: 16000,
      // 화면 글자 옮겨 적기라 깊게 생각할 필요가 없어요: 낮은 effort 로 빨리 (오래 걸리면 서버 시간 초과로 실패해요)
      output_config: { effort: 'low', format: { type: 'json_schema', schema: kind === 'assets' ? ASSET_SCHEMA : kind === 'sms' ? SMS_SCHEMA : txSchema(banks) } },
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mediaType, data: image } },
          { type: 'text', text: prompt(kind, String(hint).slice(0, 20), today, banks) },
        ],
      }],
    };
    let response;
    if (fast) {
      // 빠른 모드가 몰리거나(429) 거절되면(400) 보통 속도로 다시 읽어요
      try { response = await client.beta.messages.create({ ...params, speed: 'fast' }, { maxRetries: 0 }); }
      catch (e) { if (e.status !== 429 && e.status !== 400) throw e; console.warn('scan fast fallback', e.status, String(e.message).slice(0, 300)); }
    }
    if (!response) {
      try { response = await client.beta.messages.create(params); }
      catch (e) {
        // effort 설정이 거절되면 기본값으로 한 번 더
        if (e.status !== 400) throw e;
        console.warn('scan effort fallback', String(e.message).slice(0, 300));
        const { effort, ...oc } = params.output_config;
        response = await client.beta.messages.create({ ...params, output_config: oc });
      }
    }
    // 토큰 단위는 Opus 가격 기준이라, Haiku 로 읽으면 가격 비율(1/40)만큼만 깎아요
    await charge(req.owner, Math.ceil(unitsOf(response.usage) / 40)).catch(() => {});
    if (response.stop_reason === 'refusal') return res.status(422).json({ message: '이 이미지는 읽을 수 없었어요' });
    if (response.stop_reason === 'max_tokens') return res.status(422).json({ message: '내역이 너무 많아요. 캡처를 나눠서 올려 주세요' });
    const textBlock = response.content.find(b => b.type === 'text');
    const data = JSON.parse(textBlock ? textBlock.text : '{}');
    const usage = { input: response.usage.input_tokens, output: response.usage.output_tokens };
    if (kind === 'assets') return res.status(200).json({ ok: true, accounts: data.accounts || [], stocks: data.stocks || [], usage });
    if (kind === 'sms') {
      const pr = await fetch(`${SUPABASE_URL}/rest/v1/profiles?select=owner_name&owner=eq.${enc(req.owner)}&limit=1`, { headers: headers() }).then(r => r.json()).catch(() => []);
      const ownerName = String(((Array.isArray(pr) && pr[0]) || {}).owner_name || '').trim();
      const items = [];
      for (const m of (data.messages || []).slice(0, 40)) {
        const text = String(m.text || '').trim(); if (!text) continue;
        const app = String(m.app || '').slice(0, 30);
        const key = text.replace(/\s+/g, '').slice(0, 120);
        const p = parseSms(text, undefined, { ownerName });
        if (p.ok) items.push({ key, ok: true, app, type: p.type, amount: p.amount, merchant: p.merchant && p.merchant !== '알 수 없음' ? p.merchant : '' });
        else {
          // 은행 앱 거래내역 화면을 잘못 올리면 한 줄씩 '못 읽은 알림'으로 쌓여요: 문자·알림처럼 보이는 것만 남겨요
          const looksMsg = /Web발신|은행|뱅크|카드|페이|토스|증권|금고|농협|승인|입금|출금/.test(text);
          if (looksMsg) await recordMissed(req.owner, text, { source: 'sample', app: app || '캡처', reason: String(p.reason || '').slice(0, 80) }, ownerName, { shared: true });
          items.push({ key, ok: false, app });
        }
      }
      return res.status(200).json({ ok: true, items, usage });
    }

    // 거래내역: 카테고리·내 계좌 이체·카드값·고정지출 표시를 붙여서 돌려줌
    const me = req.owner, mine = `&owner=eq.${enc(me)}`;
    const [pr, cr, fr] = await Promise.all([
      fetch(`${SUPABASE_URL}/rest/v1/profiles?owner=eq.${enc(me)}&limit=1`, { headers: headers() }).then(r => r.json()).catch(() => []),
      fetch(`${SUPABASE_URL}/rest/v1/categories?select=name,type${mine}`, { headers: headers() }).then(r => r.json()).catch(() => []),
      fetch(`${SUPABASE_URL}/rest/v1/fixed_expenses?select=name,category,is_active,amount${mine}`, { headers: headers() }).then(r => r.json()).catch(() => []),
    ]);
    const profile = (Array.isArray(pr) && pr[0]) || {}, settings = profile.settings || {};
    const ownerName = String(profile.owner_name || (me === (process.env.APP_OWNER || '규원') ? process.env.OWNER_NAME || '' : '')).trim();
    const fixedList = Array.isArray(fr) ? fr : [];
    const aliasMap = settings.fixedAliases || {};
    const cardBills = (settings.cardBills || []).filter(Boolean);
    const salaryNames = (settings.salaryNames || []).filter(Boolean);
    const moveNames = (settings.moveNames || []).map(n => String(n).replace(/\s/g, ''));
    const isCardStatement = /카드/.test(data.source || '');
    const items = (data.items || []).filter(t => t && t.amount > 0 && /^\d{4}-\d{2}-\d{2}$/.test(t.date)).map(t => {
      const type = t.kind === '입금' ? '수입' : '지출';
      let names = (Array.isArray(cr) ? cr : []).filter(c => c.type === type).map(c => c.name);
      if (!names.length && draftCats && Array.isArray(draftCats[type])) names = draftCats[type].map(String).slice(0, 60);   // 처음 설정 중: 기본 카테고리로 분류
      const merchant = String(t.merchant || '').trim() || '알 수 없음';
      let category = pickCategory(merchant, type, names, t.time);
      if (type === '수입' && salaryNames.some(n => merchant.includes(n))) category = names.find(n => n === '월급') || category;
      const alias = type === '지출' ? fixedList.find(f => f.is_active !== false && (aliasMap[f.name] || []).some(k => k && merchant.includes(k))) : null;
      const fixed = alias || (type === '지출' ? matchFixed(merchant, fixedList, t.amount) : null);
      if (fixed && fixed.category && names.includes(fixed.category)) category = fixed.category;
      // 내 통장끼리 옮긴 돈: 예금주 본인 이름이거나 카카오뱅크 세이프박스·저금통 (문자 규칙과 같게)
      const self = /세이프박스|저금통/.test(merchant) || moveNames.includes(merchant.replace(/\s/g, '')) || (!!ownerName && merchant.replace(/\s/g, '') === ownerName);
      // 통장에서 빠지는 신용카드 카드값: 등록한 카드사 이름, 또는 '○○카드'·'카드대금'처럼 보이는 출금 (카드 명세서 화면은 제외)
      const billCo = type === '지출' && !isCardStatement ? (cardBills.find(c => merchant.includes(c)) || cardBillName(merchant)) : '';
      const cardBill = !!billCo;
      const payment = isCardStatement || /카드|일시불|할부/.test(t.method) ? (isCardStatement ? (data.source || '신용카드') : '체크카드') : '계좌이체';
      return { date: t.date, guessed: !!t.date_guessed, time: /^\d{2}:\d{2}$/.test(t.time) ? t.time : '', type, cancel: t.kind === '취소', merchant, amount: t.amount, balance: t.balance, method: t.method,
        category, payment, fixedName: fixed ? fixed.name : null, self, cardBill, billCo: billCo || '' };
    });
    return res.status(200).json({ ok: true, source: data.source || '', items, usage });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return res.status(500).json({ message: 'ANTHROPIC_API_KEY 가 올바르지 않아요' });
    if (e instanceof Anthropic.RateLimitError) return res.status(429).json({ message: '잠시 후 다시 시도해 주세요 (요청이 많아요)' });
    if (e instanceof Anthropic.APIError) return res.status(502).json({ message: `이미지 읽기 실패 (${e.status}) ${String(e.message).replace(/\s+/g, ' ').slice(0, 120)}`, error: e.message });
    return res.status(500).json({ message: `서버 오류: ${e.message}` });
  }
}
