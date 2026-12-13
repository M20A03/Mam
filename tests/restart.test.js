const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path');
// Restart safety: quick restart keeps scores; old or different-photo saves start fresh.
// Run: node tests/restart.test.js
const os = require('os');
const ROOT = path.join(__dirname, '..');
const APP = ROOT, DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'fgc-restart-')), PORT = 3792, B = `http://127.0.0.1:${PORT}`, SF = path.join(DATA, 'state.json');
const start = () => new Promise((res) => { const s = spawn(process.execPath, [APP + '/server.js'], { cwd: APP, env: { ...process.env, PORT, DATA_DIR: DATA, HOST_PIN: '2512' }, stdio: ['ignore', 'pipe', 'inherit'] }); let log = ''; s.stdout.on('data', (d) => { log += d; if (String(d).includes('running')) { s.log = log; res(s); } }); });
const stop = async (s) => { s.kill('SIGTERM'); await new Promise((r) => s.on('exit', r)); };
const j = async (m, p, b, h = {}) => { const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', ...h }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, ...(await r.json()) }; };
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
(async () => {
  let s = await start();
  const login = async () => (await fetch(B + '/api/host/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"pin":"2512"}' })).headers.get('set-cookie').split(';')[0];
  let c = await login();
  const p = await j('POST', '/api/join', { name: 'Smruti', school: 'SoS' }); const h = { 'x-player-id': p.playerId, 'x-player-token': p.token };
  await j('POST', '/api/host/start', {}, { cookie: c });
  for (let k = 0; k < 11; k++) { await j('POST', '/api/next', {}, h); await j('POST', '/api/flip', { tile: 1 }, h); await j('POST', '/api/answer', { answer: 'x' }, h); }
  await new Promise((r) => setTimeout(r, 3500)); await stop(s);

  // 1. quick restart during the event -> everyone restored, host warned
  s = await start(); c = await login();
  let me = await j('GET', '/api/me', null, h);
  ok(me.status === 200 && me.photoNo === 11, '1. quick restart: player continues at photo 11 (scores kept)');
  let hs = await j('GET', '/api/host/state', null, { cookie: c });
  ok(hs.restored && hs.restored.players === 1, '1. host page shows "Continued a previous game" notice');
  await stop(s);

  // 2. saved game older than 3 hours -> fresh start
  const st = JSON.parse(fs.readFileSync(SF)); st.savedAt -= 4 * 3600 * 1000; fs.writeFileSync(SF, JSON.stringify(st));
  s = await start(); c = await login();
  me = await j('GET', '/api/me', null, h);
  ok(me.status === 401, '2. old saved game ignored: phone is asked to join again');
  hs = await j('GET', '/api/host/state', null, { cookie: c });
  ok(hs.phase === 'lobby' && hs.players.length === 0 && !hs.restored, '2. fresh lobby, no players, no notice');
  ok(/older than 3 hours/.test(s.log), '2. server log explains why');
  await stop(s);

  // 3. photos changed -> fresh start
  const st2 = JSON.parse(fs.readFileSync(SF)); st2.photoSet = 'different'; st2.savedAt = Date.now(); fs.writeFileSync(SF, JSON.stringify(st2));
  s = await start();
  ok(/Photos have changed/.test(s.log), '3. changed photos: fresh start');
  await stop(s);

  // 4. host reset clears the notice
  s = await start(); c = await login();
  const p2 = await j('POST', '/api/join', { name: 'Test', school: 'SoS' });
  await new Promise((r) => setTimeout(r, 3500)); await stop(s); s = await start(); c = await login();
  hs = await j('GET', '/api/host/state', null, { cookie: c }); ok(!!hs.restored, '4. notice shown after restart');
  await j('POST', '/api/host/reset', { confirm: 'RESET' }, { cookie: c });
  hs = await j('GET', '/api/host/state', null, { cookie: c }); ok(!hs.restored && hs.players.length === 0, '4. Reset clears players and notice');
  await stop(s);
  console.log(fails ? `${fails} FAILED` : 'All restart checks passed'); process.exit(fails ? 1 : 0);
})();
