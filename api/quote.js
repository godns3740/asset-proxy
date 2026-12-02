import { requireAuth } from './_auth.js';
const KIS_APP_KEY = process.env.KIS_APP_KEY;
const KIS_APP_SECRET = process.env.KIS_APP_SECRET;
const KIS_BASE = 'https://openapi.koreainvestment.com:9443';

const sleep = ms => new Promise(r => setTimeout(r, ms));
let cachedToken = null;
let tokenExpiry = 0;

async function getToken() {
  if (cachedToken && Date.now() < tokenExpiry) return cachedToken;
  const r = await fetch(`${KIS_BASE}/oauth2/tokenP`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'client_credentials',
      appkey: KIS_APP_KEY,
      appsecret: KIS_APP_SECRET,
    }),
  });
  const data = await r.json();
  cachedToken = data.access_token;
  tokenExpiry = Date.now() + (data.expires_in - 60) * 1000;
  return cachedToken;
}

const US_TICKERS = new Set(['TSLA', 'NKE', 'CLIK']);
const KR_NAME_MAP = {
  '005930': '삼성전자',
  '000660': 'SK하이닉스',
  '323410': '카카오뱅크',
  '001440': '대한전선',
  '069500': 'KODEX 200',
};
const EXCD_MAP = { 'CLIK': 'NYS', 'TSLA': 'NAS', 'NKE': 'NYS' };

async function getUSPrice(token, sym) {
  const excd = EXCD_MAP[sym] || 'NAS';
  const kisHeaders = {
    'authorization': `Bearer ${token}`,
    'appkey': KIS_APP_KEY,
    'appsecret': KIS_APP_SECRET,
    'custtype': 'P',
    'Content-Type': 'application/json',
  };

  // 1. 실시간 시도
  try {
    const r = await fetch(
      `${KIS_BASE}/uapi/overseas-stock/v1/quotations/price?AUTH=&EXCD=${excd}&SYMB=${sym}`,
      { headers: { ...kisHeaders, 'tr_id': 'HHDFS00000300' } }
    );
    const data = await r.json();
    const price = parseFloat(data?.output?.last);
    if (price && price > 0) return { price, currency: 'USD', name: sym, type: 'realtime' };
  } catch(e) {}

  // 2. 전일 종가 시도 (Yahoo Finance 폴백)
  try {
    const yUrl = `https://query2.finance.yahoo.com/v8/finance/chart/${sym}?interval=1d&range=5d`;
    const yr = await fetch(yUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json' }
    });
    const yData = await yr.json();
    const closes = yData?.chart?.result?.[0]?.indicators?.quote?.[0]?.close;
    const price = closes?.filter(Boolean).slice(-1)[0];
    if (price && price > 0) return { price, currency: 'USD', name: sym, type: 'close' };
  } catch(e) {}

  return null;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-app-token');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (!(await requireAuth(req, res))) return;

  const { symbols } = req.query;
  if (!symbols) return res.status(400).json({ error: 'symbols required' });

  try {
    const token = await getToken();
    const symList = symbols.split(',').map(s => s.trim());
    const result = {};

    for (const sym of symList) {
      try {
        if (US_TICKERS.has(sym) || /^[A-Z][A-Z.]{0,5}$/.test(sym)) {   // 영문 티커는 미국 주식
          const q = await getUSPrice(token, sym);
          if (q) result[sym] = q;
        } else {
          const code = sym.replace('.KS', '');
          // 한국투자증권은 초당 호출 수 제한이 있어서, 실패하면 잠깐 쉬었다가 다시 시도합니다
          for (let attempt = 0; attempt < 3 && !result[sym]; attempt++) {
            if (attempt) await sleep(400 * attempt);
            const r = await fetch(
              `${KIS_BASE}/uapi/domestic-stock/v1/quotations/inquire-price?FID_COND_MRKT_DIV_CODE=J&FID_INPUT_ISCD=${code}`,
              {
                headers: {
                  'authorization': `Bearer ${token}`,
                  'appkey': KIS_APP_KEY,
                  'appsecret': KIS_APP_SECRET,
                  'tr_id': 'FHKST01010100',
                  'custtype': 'P',
                },
              }
            );
            const data = await r.json().catch(() => null);
            const price = parseInt(data?.output?.stck_prpr);
            const name = data?.output?.hts_kor_isnm || KR_NAME_MAP[code] || code;
            if (price && price > 0) result[sym] = { price, currency: 'KRW', name, type: 'realtime' };
          }
          await sleep(120);
        }
      } catch(e) {
        console.error(sym, e.message);
      }
    }

    res.status(200).json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}
