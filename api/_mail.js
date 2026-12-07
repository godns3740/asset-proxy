import nodemailer from 'nodemailer';

// 메일 보내기 (가계부 전용 메일 계정)
// 환경변수: MAIL_USER (보내는 주소, 예: 가계부 전용 네이버·지메일 주소), MAIL_PASS (그 계정의 앱 비밀번호)
//          MAIL_HOST (생략하면 주소로 판단: naver.com → smtp.naver.com, gmail.com → smtp.gmail.com)
//          MAIL_NAME (보내는 사람 이름, 기본 '머니머니')
// 예전 설정 NAVER_SMTP_USER / NAVER_SMTP_PASS 도 계속 읽어요 (MAIL_USER가 없을 때만)
const HOSTS = { 'naver.com': 'smtp.naver.com', 'gmail.com': 'smtp.gmail.com', 'daum.net': 'smtp.daum.net', 'kakao.com': 'smtp.kakao.com' };

export function mailConfig() {
  const dedicated = !!process.env.MAIL_USER;
  const user = (dedicated ? process.env.MAIL_USER : process.env.NAVER_SMTP_USER) || '';
  const pass = dedicated ? process.env.MAIL_PASS : process.env.NAVER_SMTP_PASS;
  if (!user || !pass) return null;
  const from = user.includes('@') ? user : `${user}@naver.com`;
  const domain = from.split('@')[1].toLowerCase();
  const host = process.env.MAIL_HOST || HOSTS[domain] || `smtp.${domain}`;
  // 네이버는 아이디만, 나머지는 주소 전체로 로그인
  const login = host === 'smtp.naver.com' ? from.split('@')[0] : from;
  return { from, host, login, pass, name: process.env.MAIL_NAME || '머니머니' };
}

export async function sendMail(msg) {
  const c = mailConfig();
  if (!c) throw new Error('메일 설정이 없어요 (MAIL_USER / MAIL_PASS)');
  const t = nodemailer.createTransport({ host: c.host, port: 465, secure: true, auth: { user: c.login, pass: c.pass } });
  return t.sendMail({ from: { name: c.name, address: c.from }, ...msg });
}
