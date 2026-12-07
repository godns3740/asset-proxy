// 알림 표본(tests/notify-corpus.json)으로 두 가지를 확인해요.
//  1) 안드로이드 앱 Filter.java: 보낼 알림/안 보낼 알림을 제대로 가르는지 (javac 가 있으면 실제 자바 코드로)
//  2) 서버 문자 규칙(parseSms): 규칙으로 읽히는지. 못 읽는 건 서버에서 AI가 읽고, 그래도 못 읽으면 '기록 못 한 알림'으로 남아요
// 실행: node tests/notify-corpus.mjs
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, copyFileSync } from 'fs';
import { execFileSync } from 'child_process';
import { tmpdir } from 'os';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { parseSms } from '../api/_sms-parse.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { samples } = JSON.parse(readFileSync(join(root, 'tests/notify-corpus.json'), 'utf8'));
let bad = 0;

// 1) Filter.java
const dir = mkdtempSync(join(tmpdir(), 'filter-'));
const pkgDir = join(dir, 'app/gagyebu/link');
mkdirSync(pkgDir, { recursive: true });
copyFileSync(join(root, 'android/app/src/main/java/app/gagyebu/link/Filter.java'), join(pkgDir, 'Filter.java'));
const j = s => JSON.stringify(s);   // JSON 문자열은 자바 문자열로도 유효 (\n, \" 등)
writeFileSync(join(pkgDir, 'Run.java'), `package app.gagyebu.link;
public class Run { public static void main(String[] a) {
  String[][] s = { ${samples.map(x => `{${j(x.pkg)},${j(x.title)},${j(x.body)}}`).join(',\n')} };
  for (String[] x : s) System.out.println(Filter.textToSend(x[0], "app.gagyebu", x[1], x[2]) != null ? "1" : "0");
} }`);
let sent = null;
try {
  execFileSync('javac', ['-encoding', 'UTF-8', '-d', dir, join(pkgDir, 'Filter.java'), join(pkgDir, 'Run.java')]);
  sent = execFileSync('java', ['-Dfile.encoding=UTF-8', '-cp', dir, 'app.gagyebu.link.Run']).toString().trim().split('\n').map(v => v === '1');
} catch (e) { console.log('자바가 없어 Filter 시험은 건너뜀:', e.message.split('\n')[0]); }

// 2) 서버 규칙
const now = new Date(Date.UTC(2026, 11, 7, 12));
let ruleOk = 0, aiNeeded = 0;
samples.forEach((x, i) => {
  const text = x.title && !/^[\d-]+$/.test(x.title) ? `${x.title}\n${x.body}` : x.body;
  const p = parseSms(text, now, {});
  const tag = [];
  if (sent) {
    const ok = sent[i] === x.send;
    if (!ok) { bad++; tag.push(`❌ 앱 필터: ${sent[i] ? '보냄' : '안 보냄'} (기대 ${x.send ? '보냄' : '안 보냄'})`); }
  }
  if (x.send && !x.ad) {
    if (p.ok) ruleOk++; else aiNeeded++;
    if (x.rule && !p.ok) { bad++; tag.push(`❌ 규칙으로 못 읽음: ${p.reason}`); }
  }
  if (x.gap) tag.push(`ℹ️ ${x.gap}`);
  console.log(`${tag.some(t => t.startsWith('❌')) ? '✗' : '✓'} [${x.pkg.split('.').slice(-2).join('.')}] ${x.body.replace(/\n/g, ' ').slice(0, 44)}${p.ok ? ` → ${p.kind} ${p.amount}원 ${p.merchant}` : ''}${tag.length ? '\n    ' + tag.join('\n    ') : ''}`);
});
console.log(`\n표본 ${samples.length}개 · 규칙으로 읽힘 ${ruleOk} · AI가 읽어야 함 ${aiNeeded} · 실패 ${bad}`);
process.exit(bad ? 1 : 0);
