import { crudHandler } from './_crud.js';
export default crudHandler('transactions', {
  order: 'date.desc',
  // 날짜 모양이 아닌 값은 버려요 (주소에 다른 조건을 끼워 넣지 못하게)
  extraFilters: q => {
    const day = v => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
    if (day(q.start) && day(q.end)) return `&date=gte.${q.start}&date=lte.${q.end}`;
    if (typeof q.month === 'string' && /^\d{4}-\d{2}$/.test(q.month)) return `&date=gte.${q.month}-01&date=lte.${q.month}-31`;
    return '';
  },
});
