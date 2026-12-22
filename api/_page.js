// Supabase(PostgREST)는 한 번에 최대 1000줄만 돌려줘요. 넘으면 오래된 줄이 말없이 빠지므로 1000줄씩 이어서 받아요.
// order 에는 같은 값이 없도록 마지막에 id 를 넣어 주세요 (페이지가 겹치거나 빠지지 않게)
const PAGE = 1000, MAX_PAGES = 200;
export async function getAll(url, init) {
  const rows = [];
  for (let p = 0; p < MAX_PAGES; p++) {
    const r = await fetch(`${url}${url.includes('?') ? '&' : '?'}limit=${PAGE}&offset=${p * PAGE}`, init);
    if (!r.ok) return r;
    const d = await r.json().catch(() => null);
    if (!Array.isArray(d)) return new Response(JSON.stringify(d), { status: 500, headers: { 'Content-Type': 'application/json' } });
    rows.push(...d);
    if (d.length < PAGE) break;
  }
  return new Response(JSON.stringify(rows), { status: 200, headers: { 'Content-Type': 'application/json' } });
}
// 정렬 끝에 id 를 붙여 순서가 늘 같게
export const withId = order => /(^|,)id\./.test(order) ? order : `${order},id.asc`;
