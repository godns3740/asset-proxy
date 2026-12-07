// 은행·카드·페이 구분 (자동 기록에서 어느 곳 알림인지, 어느 카드인지 알아내기)
// k 는 앱(index.html ST_BANKS)의 이름과 같아야 해요. 카드사를 은행보다 먼저 봐요 (신한카드 ↔ 신한은행)
export const INSTS = [
  { k: '현대카드', re: /현대카드|^\s*현대\s+\S+\s*(승인|취소)/m },
  { k: '삼성카드', re: /삼성카드|삼성\s?\d{4}\s?(승인|취소)/ },
  { k: '신한카드', re: /신한카드|SOL\s*페이|신한\s?\d{4}\s?(승인|취소)/ },
  { k: 'KB국민카드', re: /국민카드|KB카드|KB국민체크|KB국민카드|KB\s?Pay|국민\s?\d{4}\s?(승인|취소)/i },
  { k: '롯데카드', re: /롯데카드|롯데\s?\d{4}\s?(승인|취소)/ },
  { k: '하나카드', re: /하나카드|하나\s?\d{4}\s?(승인|취소)/ },
  { k: '우리카드', re: /우리카드|우리\s?\d{4}\s?(승인|취소)/ },
  { k: 'BC카드', re: /BC카드|비씨카드|\bBC\s?\d{4}|페이북/ },
  { k: 'NH농협카드', re: /농협카드|NH카드|NH농협카드|NH\s?\d{4}\s?(승인|취소)/ },
  { k: '카카오뱅크', re: /카카오뱅크/ },
  { k: '토스뱅크', re: /토스뱅크/ },
  { k: '케이뱅크', re: /케이뱅크|K\s?뱅크/ },
  { k: '신한은행', re: /신한은행|신한\s?SOL|^\s*\[?신한\]?\s*\d{2}\/\d{2}|\[신한\]|신한\d{2}\/\d{2}/m },
  { k: 'KB국민은행', re: /국민은행|KB스타|KB국민|\[KB\]/ },
  { k: '우리은행', re: /우리은행|우리\s?WON|\[우리\]/ },
  { k: '하나은행', re: /하나은행|하나원큐|\[하나\]/ },
  { k: 'NH농협', re: /NH농협|농협|NH스마트/ },
  { k: 'IBK기업은행', re: /IBK|기업은행|i-ONE/i },
  { k: '새마을금고', re: /새마을|MG더뱅킹|\[MG\]/ },
  { k: '우체국', re: /우체국/ },
  { k: 'SC제일은행', re: /SC제일|제일은행/ },
  { k: '카카오페이', re: /카카오\s?페이|카카오\s?머니/ },
  { k: '네이버페이', re: /네이버\s?페이/ },
  { k: '토스', re: /토스\s?페이|토스\s?머니|^토스\s*$/m },
];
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
export function cardOf(text, payment, inst) {
  if (payment !== '체크카드' && payment !== '신용카드') return null;
  if (!inst || /페이$|^토스$/.test(inst)) return null;
  const t = String(text || '');
  const last4 = (/(?:카드|체크|신용|[가-힣])\s?\(?(\d{4})\)?\s?(?:승인|취소|님|\n|$)/m.exec(t) || /\((\d{4})\)/.exec(t) || [])[1];
  const bank = !/카드$/.test(inst);   // 은행 체크카드 (예: 카카오뱅크 통장에 연결된 카드)
  return `${inst}${bank ? ' 체크' : ''}${last4 ? ` (${last4})` : ''}`;
}
