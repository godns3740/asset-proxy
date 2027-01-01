// 은행·카드·페이 구분 (자동 기록에서 어느 곳 알림인지, 어느 카드인지 알아내기)
// k 는 앱(index.html ST_BANKS)의 이름과 같아야 해요. 카드사를 은행보다 먼저 봐요 (신한카드 ↔ 신한은행)
export const INSTS = [
  { k: '현대카드', re: /현대카드|^\s*현대\s+\S+\s*(승인|취소)/m },
  { k: '삼성카드', re: /삼성카드|monimo|모니모|삼성\s?\d{4}\s?(승인|취소)/i },
  { k: '신한카드', re: /신한카드|SOL\s*페이|신한\s?\d{4}\s?(승인|취소)/ },
  { k: 'KB국민카드', re: /국민카드|KB카드|KB국민체크|KB국민카드|KB\s?Pay|국민\s?\d{4}\s?(승인|취소)/i },
  { k: '롯데카드', re: /롯데카드|롯데\s?\d{4}\s?(승인|취소)/ },
  { k: '하나카드', re: /하나카드|하나\s?\d{4}\s?(승인|취소)/ },
  { k: '우리카드', re: /우리카드|우리\s?\d{4}\s?(승인|취소)/ },
  { k: 'BC카드', re: /BC카드|비씨카드|\bBC\s?\d{4}|페이북/ },
  { k: 'NH농협카드', re: /농협카드|NH카드|NH농협카드|NH\s?pay|NH\s?\d{4}\s?(승인|취소)/i },
  { k: '카카오뱅크', re: /카카오뱅크/ },
  { k: '토스뱅크', re: /토스뱅크/ },
  { k: '케이뱅크', re: /케이뱅크|K\s?뱅크/ },
  { k: '신한은행', re: /신한은행|신한\s?SOL|슈퍼\s?SOL|^\s*\[?신한\]?\s*\d{2}\/\d{2}|\[신한\]|신한\d{2}\/\d{2}/m },
  { k: 'KB국민은행', re: /국민은행|KB스타|KB국민|\[KB\]/ },
  { k: '우리은행', re: /우리은행|우리\s?WON|\[우리\]/ },
  { k: '하나은행', re: /하나은행|하나원큐|\[하나\]/ },
  { k: 'NH농협', re: /NH농협|농협|NH스마트|NH올원|NH콕/ },
  { k: 'IBK기업은행', re: /IBK|기업은행|i-ONE/i },
  { k: '새마을금고', re: /새마을|MG더뱅킹|\[MG\]/ },
  { k: '우체국', re: /우체국/ },
  { k: 'SC제일은행', re: /SC제일|제일은행/ },
  { k: '카카오페이', re: /카카오\s?페이|카카오\s?머니/ },
  { k: '네이버페이', re: /네이버\s?페이/ },
  { k: '토스', re: /토스\s?페이|토스\s?머니|^토스\s*$/m },
];
// Apple Pay(지갑 앱) 카드 이름으로 카드사 찾기: '현대 Z work', '삼성 taptap O', '카카오뱅크 체크카드' 처럼 앞 글자가 회사 이름이에요
const WALLET = [[/^현대/, '현대카드'], [/^삼성/, '삼성카드'], [/^신한/, '신한카드'], [/^(KB|국민)/i, 'KB국민카드'], [/^롯데/, '롯데카드'], [/^하나/, '하나카드'],
  [/^우리/, '우리카드'], [/^(BC|비씨)/i, 'BC카드'], [/^(NH|농협)/i, 'NH농협카드'], [/^카카오\s?뱅크|^카카오/, '카카오뱅크'], [/^토스/, '토스뱅크'], [/^(케이|K)\s?뱅크/i, '케이뱅크']];
export function instOfCard(name) {
  const n = String(name || '').trim();
  const hit = INSTS.find(x => x.re.test(n)) || null;
  if (hit) return hit.k;
  const w = WALLET.find(([re]) => re.test(n));
  return w ? w[1] : null;
}
// 문자 앱 이름은 어느 은행인지 알려 주지 않아서 빼고 봐요
const MSG_APP = /메시지|문자|Messages|messaging|카카오톡/i;

/** 알림 글자(+보낸 앱 이름)로 어느 은행·카드·페이인지. 모르면 null */
export function instOf(text, appName = '') {
  const app = appName && !MSG_APP.test(appName) ? appName : '';
  const hay = `${app}\n${String(text || '').slice(0, 300)}`;
  const hit = INSTS.find(x => x.re.test(hay));
  return hit ? hit.k : null;
}

/** 카드 결제면 카드 이름 (예: '삼성카드 (1234)', '카카오뱅크 체크'). 카드가 아니면 null */
// 통장·계좌 번호 끝 4자리는 카드 번호가 아니에요 (카카오뱅크: '입출금통장(1234)') → 빼고 찾아요
const noAcct = s => String(s || '').replace(/(입출금|통장|계좌|예금|저축|세이프박스|모임)[^\s()]*\s?\(\d{4}\)/g, '$1');
export function cardOf(text, payment, inst) {
  if (payment !== '체크카드' && payment !== '신용카드') return null;
  if (!inst || /페이$|^토스$/.test(inst)) return null;
  const t = noAcct(text);
  const last4 = (/(?:카드|체크|신용|[가-힣])\s?\(?(\d{4})\)?\s?(?:승인|취소|님|\n|$)/m.exec(t) || /\((\d{4})\)/.exec(t) || [])[1];
  const bank = !/카드$/.test(inst);   // 은행 체크카드 (예: 카카오뱅크 통장에 연결된 카드)
  return `${inst}${bank ? ' 체크' : ''}${last4 ? ` (${last4})` : ''}`;
}

/** 알림 속 카드 끝 4자리 (없으면 '') */
export function last4Of(text) {
  const t = noAcct(text);
  return (/(?:카드|체크|신용|[가-힣])\s?\(?(\d{4})\)?\s?(?:승인|취소|님|\n|$)/m.exec(t) || /\((\d{4})\)/.exec(t) || [])[1] || '';
}

/**
 * 처음 설정에서 등록한 카드(settings.cards)로 신용/체크를 바로잡아요.
 * 같은 카드사 카드가 모두 체크면 체크, 모두 신용이면 신용. 끝 4자리가 찍혀 있으면 그 카드로.
 * 등록한 카드가 하나뿐이고 알림에 끝 4자리가 없으면 그 카드 이름으로 모아요.
 * → { payment, card } (바꿀 게 없으면 원래 값)
 */
export function applyMyCards(tx, text, inst, cards) {
  const out = { payment: tx.payment, card: tx.card };
  if (!inst || (tx.payment !== '신용카드' && tx.payment !== '체크카드') || !cards) return out;
  const mine = Object.entries(cards).filter(([k, v]) => v && !v.same && v.kind && (v.issuer === inst || k.startsWith(inst)));
  if (!mine.length) return out;
  const l4 = last4Of(text);
  const has4 = ([k, v]) => v.last4 === l4 || k.endsWith(`(${l4})`);
  const pick = l4 && mine.some(has4) ? mine.filter(has4) : mine;
  const kinds = new Set(pick.map(([, v]) => v.kind));
  if (kinds.size === 1) out.payment = kinds.has('credit') ? '신용카드' : '체크카드';
  out.card = cardOf(text, out.payment, inst);
  if (pick.length === 1) out.card = pick[0][0];   // 등록한 카드 하나로 딱 맞으면 그 카드 이름으로 (카드 탭에 따로 안 생기게)
  return out;
}

/** 신용카드 카드값이 실제로 빠져나간 알림인지 (예정·청구 안내는 아님) */
export const billPaidText = text => /출금|납부(?:되|완료)|결제(?:되었|완료)|빠져/.test(text) && !/예정|청구\s*(?:금액|서|내역)|안내/.test(text);

// 통장에서 빠져나가는 신용카드 카드값처럼 보이는 이름 → 카드사 이름 (모르면 '카드', 아니면 '')
//  예: '신한카드', '삼성카드(주)', 'KB카드결제', '현대카드 자동이체', '카드대금'
const CARD_CO = /(신한|삼성|현대|롯데|하나|우리|비씨|BC|KB국민|KB|국민|NH농협|농협|NH|씨티|IBK|기업|광주|전북|제주|수협|카카오|토스|케이뱅크)\s*카드/i;
export function cardBillName(name) {
  const n = String(name || '').replace(/\s+/g, ' ').trim();
  if (!n || n.length > 30) return '';
  const m = CARD_CO.exec(n);
  if (m) return instOfCard(m[0]) || m[0].replace(/\s+/g, '');
  if (/카드\s*(대금|결제|값|이용대금|청구)/.test(n)) return '카드';
  return '';
}
