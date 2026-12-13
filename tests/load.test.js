// End-to-end test: boots the server, simulates many faculty playing at once, checks scoring.
// Run: node tests/load.test.js   (optional: PLAYERS=300)
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

const PORT = 3456;
const BASE = `http://127.0.0.1:${PORT}`;
const N = Number(process.env.PLAYERS || 300);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fgc-'));
const faculty = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'game-data', 'faculty.json'), 'utf8')).faculty;

let failures = 0;
const check = (cond, msg) => { if (!cond) { failures++; console.log('FAIL', msg); } };

async function req(method, p, body, h = {}) {
  const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...h }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data, headers: r.headers };
}

(async () => {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT, DATA_DIR: dataDir, HOST_PIN: '9999' }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((res) => srv.stdout.on('data', (d) => String(d).includes('running') && res()));

  // host login
  const login = await req('POST', '/api/host/login', { pin: '9999' });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const H = { cookie };
  check((await req('POST', '/api/host/login', { pin: 'x' })).status === 401, 'wrong PIN rejected');

  // joins
  const cfg = (await req('GET', '/api/config')).data;
  const t0 = Date.now();
  const players = await Promise.all(Array.from({ length: N }, (_, i) =>
    req('POST', '/api/join', { name: `Player ${i}`, school: ['School of Sciences', 'SoS', 'SOSS', 'School of Commerce'][i % 4] }).then((r) => ({ i, ...r.data }))));
  console.log(`${N} joins in ${Date.now() - t0} ms`);
  check(players.every((p) => p.playerId), 'all joined');
  check((await req('POST', '/api/join', { name: 'X', school: 'SoS' })).status === 400, 'short name rejected');
  check((await req('POST', '/api/join', { name: 'Xy', school: '' })).status === 400, 'empty school rejected');

  const auth = (p) => ({ 'x-player-id': p.playerId, 'x-player-token': p.token });
  check((await req('POST', '/api/next', {}, auth(players[0]))).status === 400, 'cannot start before host');

  await req('POST', '/api/host/start', {}, H);

  // Anti-cheat: me response must never contain the name before answering
  const p0 = players[0];
  let s = (await req('POST', '/api/next', {}, auth(p0))).data;
  check(s.round && s.round.revealName === undefined, 'name hidden during round');
  check((await req('GET', `/api/tile/5?pid=${p0.playerId}&t=${p0.token}`)).status === 403, 'unflipped tile blocked');
  check((await req('GET', `/api/photo?pid=${p0.playerId}&t=${p0.token}`)).status === 403, 'full photo blocked');
  check((await req('POST', '/api/answer', { answer: 'x' }, auth(p0))).status === 400, 'answer before flip rejected');
  s = (await req('POST', '/api/flip', { tile: 5 }, auth(p0))).data;
  check(s.round.potential === 100, 'first flip free');
  check((await req('GET', `/api/tile/5?pid=${p0.playerId}&t=${p0.token}`)).status === 200, 'flipped tile served');
  s = (await req('POST', '/api/flip', { tile: 6 }, auth(p0))).data;
  check(s.round.potential === 90, 'second flip -10');
  s = (await req('POST', '/api/flip', { tile: 7 }, auth(p0))).data;
  check(s.round.potential === 80, 'third flip -10');
  check((await req('POST', '/api/flip', { tile: 8 }, auth(p0))).status === 400, 'fourth flip blocked');

  // To know the right answer in this test, peek at the host faculty list is not enough (order is secret),
  // so answer wrong here and verify zero points.
  s = (await req('POST', '/api/answer', { answer: 'Santa Claus' }, auth(p0))).data;
  check(s.round.done && s.round.points === 0 && s.round.correct === false, 'wrong answer = 0');
  check(typeof s.round.revealName === 'string', 'name revealed after answer');
  check((await req('GET', `/api/photo?pid=${p0.playerId}&t=${p0.token}`)).status === 200, 'photo after answer');

  // Everyone plays all photos concurrently. Each guesses by trying the revealed name from a previous
  // round is impossible, so: players with even index answer with the right name using a brute-force
  // helper: we learn the name only after answering, so we use a second player trick is not possible.
  // Instead, simulate realistic mix: answer a random faculty name (sometimes right) and verify the
  // points match the rule from the server's own verdict.
  const names = faculty.map((f) => f.name);
  const t1 = Date.now();
  let correct = 0, answered = 0, ruleViolations = 0;
  await Promise.all(players.map(async (p) => {
    let st = (await req('GET', '/api/me', null, auth(p))).data;
    while (!st.finished) {
      st = (await req('POST', '/api/next', {}, auth(p))).data;
      if (st.finished && st.round.done) break;
      const flips = 1 + (p.i % 3);
      for (let k = 0; k < flips; k++) st = (await req('POST', '/api/flip', { tile: (k * 5 + p.i) % 16 }, auth(p))).data;
      const guess = names[Math.floor(Math.random() * names.length)];
      st = (await req('POST', '/api/answer', { answer: 'Dr ' + guess.toLowerCase() + ' sir' }, auth(p))).data;
      answered++;
      const expected = st.round.correct ? 100 - 10 * (st.round.flips.length - 1) : 0;
      if (st.round.points !== expected) ruleViolations++;
      if (st.round.correct) correct++;
      if (st.photoNo >= st.photosTotal) break;
    }
  }));
  console.log(`${answered} answers from ${N} players in ${Date.now() - t1} ms (${correct} correct by chance)`);
  check(ruleViolations === 0, 'points always follow 100 / 90 / 80 rule');
  check(correct > 0, 'correct answers recognised');

  const screen = (await req('GET', '/api/screen')).data;
  check(screen.leaderboard.length === 10, 'top 10 shown');
  check(screen.leaderboard.every((r, i, a) => i === 0 || a[i - 1].total >= r.total), 'leaderboard sorted');
  check(screen.counts.finished === N, `all finished (${screen.counts.finished}/${N})`);

  const host = (await req('GET', '/api/host/state', null, H)).data;
  check(host.players.length === N, 'host sees all players');

  await req('POST', '/api/host/end', {}, H);
  const ended = (await req('GET', '/api/screen')).data;
  check(ended.phase === 'ended' && ended.gallery.length === faculty.length, 'gallery at end');
  check((await req('GET', `/api/gallery/${ended.gallery[0].id}`)).status === 200, 'gallery photo served at end');
  const csv = await req('GET', '/api/host/results.csv', null, H);
  check(String(csv.data).split('\n').length === N + 1, 'CSV has all players');

  // persistence: restart and confirm players restored
  await new Promise((r) => setTimeout(r, 3500));
  srv.kill('SIGTERM');
  await new Promise((r) => srv.on('exit', r));
  const srv2 = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT, DATA_DIR: dataDir }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((res) => srv2.stdout.on('data', (d) => String(d).includes('running') && res()));
  const after = (await req('GET', '/api/screen')).data;
  check(after.counts.joined === N && after.phase === 'ended', 'state survives restart');
  srv2.kill();

  console.log(failures ? `${failures} check(s) FAILED` : 'All end-to-end checks passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
