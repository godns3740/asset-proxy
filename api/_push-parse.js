import Anthropic from '@anthropic-ai/sdk';

// 안드로이드 '가계부 연결' 앱이 보낸 은행·카드 앱 알림(푸시)을 읽음.
// 푸시 문구는 앱마다 제각각이라 문자 규칙(_sms-parse) 대신 Claude 로 읽고, 문자와 같은 모양으로 돌려줌.
// 비용 때문에 가장 싼 모델(Haiku)로 읽어요. 화면·알림 글자를 옮겨 적는 일이라 충분해요
const MODEL = 'claude-haiku-5-5';

const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['is_transaction', 'kind', 'amount', 'merchant', 'payment', 'date', 'time', 'balance', 'to_self'],
  properties: {
    is_transaction: { type: 'boolean', description: '실제로 돈이 오간 알림이면 true. 광고·혜택·예정·한도·로그인 안내면 false' },
    kind: { type: 'string', enum: ['입금', '출금', '결제', '취소', ''] },
    amount: { type: 'integer', description: '거래 금액(원). 잔액·누적 금액이 아님' },
    merchant: { type: 'string', description: '가게 이름 또는 돈을 보내거나 받은 사람·회사 이름 (알림 그대로). 모르면 빈 문자열' },
    payment: { type: 'string', enum: ['체크카드', '신용카드', '계좌이체', '토스', '카카오페이', '현금', ''] },
    date: { type: 'string', description: '알림에 적힌 날짜 MM/DD. 없으면 빈 문자열' },
    time: { type: 'string', description: '알림에 적힌 시각 HH:MM (24시간). 없으면 빈 문자열' },
    balance: { type: 'integer', description: '거래 후 잔액(원). 없으면 -1' },
    to_self: { type: 'boolean', description: '보낸 사람·받는 사람이 예금주 본인이면 true (내 계좌끼리 옮긴 돈)' },
  },
};

const kst = () => new Date(Date.now() + 9 * 3600e3);
const pad = n => String(n).padStart(2, '0');

/** 알림 글자 → parseSms 와 같은 모양 { ok, kind, isCancel, type, amount, date, time, merchant, payment, isSelfTransfer, isSafebox, balance, bank } 또는 null */
export async function parsePush(text, ownerName = '', appName = '') {
  if (!process.env.ANTHROPIC_API_KEY || !text) return null;
  const now = kst();
  try {
    const client = new Anthropic();
    const res = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 2000,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{
        role: 'user',
        content: `휴대폰에 뜬 금융 앱 알림이에요${appName ? ` (보낸 앱: ${appName})` : ''}. 오늘은 ${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())}예요.${ownerName ? ` 예금주 이름은 ${ownerName}예요.` : ''}
거래 하나를 읽어 주세요. 카드 결제·승인은 '결제', 통장에서 나간 돈은 '출금', 들어온 돈은 '입금', 결제 취소·환불은 '취소'예요.
신용카드라고 적혀 있으면 신용카드, 체크카드나 통장 결제면 체크카드, 계좌 송금·이체면 계좌이체예요.

알림:
${text.slice(0, 1500)}`,
      }],
    });
    if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens') return null;
    const block = res.content.find(b => b.type === 'text');
    const d = JSON.parse(block ? block.text : '{}');
    if (!d.is_transaction || !d.kind || !(d.amount > 0)) return { ok: false, reason: '거래 알림이 아니에요' };

    // 날짜·시각: 알림에 없으면 지금 (알림은 거래 직후에 오니까)
    let date = `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())}`;
    const dm = /^(\d{1,2})\/(\d{1,2})$/.exec(d.date || '');
    if (dm) { let y = now.getUTCFullYear(); if (+dm[1] > now.getUTCMonth() + 1 + 1) y--; date = `${y}-${pad(+dm[1])}-${pad(+dm[2])}`; }
    const time = /^\d{1,2}:\d{2}$/.test(d.time || '') ? d.time.padStart(5, '0') : `${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}`;

    const isCancel = d.kind === '취소';
    const merchant = (d.merchant || '').trim() || (d.kind === '입금' ? '입금' : '알 수 없음');
    const payment = d.payment || (d.kind === '결제' ? '체크카드' : '계좌이체');
    const isSafebox = /세이프박스|저금통/.test(merchant);
    const bank = /카카오뱅크/.test(text + appName) ? '카카오뱅크' : /새마을금고/.test(text + appName) ? '새마을금고' : /신한/.test(appName) ? '신한' : '';
    return {
      ok: true, kind: d.kind === '결제' ? '결제' : d.kind, isCancel,
      type: d.kind === '입금' ? '수입' : '지출',
      amount: d.amount, date, time, merchant, payment,
      isSelfTransfer: isSafebox || (!!d.to_self && payment === '계좌이체'), isSafebox,
      balance: d.balance >= 0 ? d.balance : null, bank, viaAi: true, timeGuessed: !/^\d{1,2}:\d{2}$/.test(d.time || ''),
    };
  } catch (e) {
    return null;   // 못 읽으면 문자 규칙으로
  }
}
