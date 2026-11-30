// Demo-mode spin collector. Usage: node crawler/spin.js <spins> <out.jsonl> [rateMs]
const { chromium } = require('playwright');
const fs = require('fs');
const N = +process.argv[2] || 50, OUT = process.argv[3] || 'data/spins.jsonl', RATE = +process.argv[4] || 700;
const URL = 'https://demogamesfree.pragmaticplay.net/gs2c/openGame.do?gameSymbol=vs20olympx&websiteUrl=https%3A%2F%2Fdemogamesfree.pragmaticplay.net&jurisdiction=99&lobby_url=https%3A%2F%2Fwww.pragmaticplay.com%2Fen%2F&lang=en&cur=USD';
const parse = t => Object.fromEntries(t.split('&').map(kv => { const i = kv.indexOf('='); return [kv.slice(0, i), kv.slice(i + 1)]; }));

(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  let mgc = null;
  p.on('response', r => { if (/gameService/.test(r.url())) { const m = (r.request().postData() || '').match(/mgckey=([^&]+)/); if (m) mgc = decodeURIComponent(m[1]); } });
  await p.goto(URL, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
  await p.waitForTimeout(8000);
  if (!mgc) { console.error('no mgckey'); process.exit(1); }
  let index = 2, counter = 3; // doInit used index=1,counter=1
  const call = async (action, extra = {}) => {
    const body = new URLSearchParams({ action, symbol: 'vs20olympx', index: String(index++), counter: String(counter), repeat: '0', mgckey: mgc, ...extra }).toString();
    counter += 2;
    const r = await p.evaluate(async body => { const x = await fetch('/gs2c/ge/v3/gameService', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body }); return { s: x.status, t: await x.text() }; }, body);
    if (r.s !== 200) { console.error('HTTP', r.s, 'stop'); process.exit(2); }
    return parse(r.t);
  };
  const out = fs.createWriteStream(OUT, { flags: 'a' });
  const num = v => parseFloat(String(v || '0').replace(/,/g, ''));
  const BET = 20; // c=1 x l=20
  let totalBet = 0, totalWin = 0, bal = null;
  for (let i = 1; i <= N; i++) {
    const steps = [];
    let d = await call('doSpin', { c: '1', l: '20', bl: '0' });
    const before = num(d.balance) + BET; // balance before this spin
    steps.push({ action: 'doSpin', ...d });
    let guard = 0, unknown = false;
    while (guard++ < 300) {
      let act = null;
      if (d.na === 'c') act = 'doCollect';               // collect tumble/win
      else if (d.na === 'fso') act = 'doFSOption';       // free-spin option
      else if (d.na === 'fs' || d.na === 'm') act = 'doSpin'; // next free spin
      else if (d.na === 's') break;                      // idle: round over
      else { unknown = true; break; }
      d = await call(act, act === 'doSpin' ? { c: '1', l: '20', bl: '0' } : act === 'doFSOption' ? { ind: '0' } : {});
      steps.push({ action: act, ...d });
      await new Promise(r => setTimeout(r, 150));
    }
    if (unknown) { console.error('unknown na=' + d.na + ' at round ' + i + ', saving and stopping'); out.write(JSON.stringify({ round: i, unknown: d.na, steps }) + '\n'); break; }
    const win = num(d.balance) - before + BET;
    totalBet += BET; totalWin += win; bal = num(d.balance);
    out.write(JSON.stringify({ round: i, bet: BET, win, balance: bal, steps }) + '\n');
    if (i % 100 === 0) console.log(`${i}/${N} RTP so far ${(totalWin / totalBet * 100).toFixed(1)}%`);
    await new Promise(r => setTimeout(r, RATE));
  }
  out.end(); await b.close();
  console.log(`done: total bet ${totalBet}, total win ${totalWin.toFixed(2)}, RTP ${(totalWin / totalBet * 100).toFixed(2)}%`);
})();
