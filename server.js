// Christmas Faculty Grid Challenge — single-file game server.
// Faculty join on phones, the laptop on the big screen shows the live leaderboard,
// the organiser controls the game from /host.

const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const { Jimp } = require('jimp');
const { buildProfile, isCorrect } = require('./lib/matcher');
const CONFIG = require('./game-data/config.json');

const PORT = process.env.PORT || 3000;
const HOST_PIN = String(process.env.HOST_PIN || CONFIG.defaultHostPin);
const DATA_DIR = process.env.DATA_DIR || (process.env.VERCEL ? '/tmp/data' : path.join(__dirname, 'data'));
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const GRID = Number(CONFIG.gridSize) || 5;      // 5 x 5 tiles by default
const SIZE = GRID * Math.floor(750 / GRID);       // square photo size, divisible by GRID
const ROUND_MS = CONFIG.secondsPerPhoto * 1000;
const GRACE_MS = 2500;                            // network allowance at the buzzer
const MAX_FLIPS = CONFIG.maxFlips;                // 3
const BASE_POINTS = CONFIG.basePoints;            // 100
const FLIP_COST = CONFIG.costPerExtraFlip;        // 10

// ---------- Faculty photos: load, square-crop, slice into tiles (kept in memory only) ----------
const faculty = [];          // { id, name, profile, full: Buffer, tiles: Buffer[] }
const facultyById = new Map();

async function loadFaculty() {
  const dir = path.join(__dirname, 'game-data', 'photos');
  const meta = JSON.parse(fs.readFileSync(path.join(__dirname, 'game-data', 'faculty.json'), 'utf8')).faculty || [];
  const metaByFile = new Map(meta.map((m) => [m.photo.toLowerCase(), m]));
  const files = fs.readdirSync(dir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).sort();
  for (const file of files) {
    const m = metaByFile.get(file.toLowerCase()) || {};
    const name = m.name || path.parse(file).name.replace(/[_]+/g, ' ').trim();
    const img = await Jimp.read(path.join(dir, file));
    // centre-crop to a square, biased towards the top where the face usually is
    const side = Math.min(img.bitmap.width, img.bitmap.height);
    const x = Math.round((img.bitmap.width - side) / 2);
    const y = img.bitmap.height > side ? Math.round((img.bitmap.height - side) * 0.2) : 0;
    img.crop({ x, y, w: side, h: side }).resize({ w: SIZE, h: SIZE });
    const full = await img.getBuffer('image/jpeg', { quality: 85 });
    // Tiles: photos are pre-cropped (tools/crop_faces.py) so the face sits off-centre with background kept.
    const t = SIZE / GRID;
    const tiles = [];
    for (let r = 0; r < GRID; r++) {
      for (let c = 0; c < GRID; c++) {
        tiles.push(await img.clone().crop({ x: c * t, y: r * t, w: t, h: t }).getBuffer('image/jpeg', { quality: 85 }));
      }
    }
    const id = crypto.createHash('sha1').update(file).digest('hex').slice(0, 12); // deterministic opaque id
    const entry = { id, file, name, profile: buildProfile(name, m.alsoAccept || []), full, tiles };
    faculty.push(entry);
    facultyById.set(id, entry);
  }
  console.log(`Loaded ${faculty.length} faculty photos`);
}

// ---------- Game state ----------
let game = { phase: 'lobby', startedAt: null, endedAt: null };
let players = new Map();     // id -> player
let feed = [];               // recent highlights for the big screen
let dirty = false;

function newPlayer(name, school) {
  const ids = faculty.map((f) => f.file);
  // Fisher-Yates shuffle, then take the configured number of photos
  for (let i = ids.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [ids[i], ids[j]] = [ids[j], ids[i]]; }
  return {
    id: crypto.randomBytes(8).toString('hex'),
    token: crypto.randomBytes(18).toString('hex'),
    name, school,
    joinedAt: Date.now(),
    order: ids.slice(0, Math.min(CONFIG.photosPerPlayer, ids.length)), // stored by file name so restarts keep working
    idx: 0,              // index of the current / next photo
    round: null,         // { startedAt, flips: [], done, correct, points, answer, timeMs }
    history: [],
    total: 0,
    timeMs: 0,
    correctCount: 0,
    finished: false,
  };
}

const fileToFaculty = (file) => faculty.find((f) => f.file === file);

function closeRoundIfExpired(p, now = Date.now()) {
  const r = p.round;
  if (r && !r.done && now > r.startedAt + ROUND_MS + GRACE_MS) finishRound(p, null, ROUND_MS);
}

function finishRound(p, answer, elapsed) {
  const r = p.round;
  const fac = fileToFaculty(p.order[p.idx]);
  const correct = answer != null && isCorrect(answer, fac.profile, faculty.map((f) => f.profile));
  const points = correct ? Math.max(0, BASE_POINTS - FLIP_COST * Math.max(0, r.flips.length - 1)) : 0;
  Object.assign(r, { done: true, correct, points, answer: answer || '', timeMs: Math.min(elapsed, ROUND_MS) });
  p.history.push({ photo: fac.file, flips: r.flips.length, correct, points, answer: answer || '', timeMs: r.timeMs });
  p.total += points;
  p.timeMs += r.timeMs;
  if (correct) {
    p.correctCount++;
    if (r.flips.length === 1) pushFeed(`${p.name} (${shortSchool(p.school)}) named a face with just 1 tile!`);
  }
  if (p.idx + 1 >= p.order.length) {
    p.finished = true;
    pushFeed(`${p.name} finished all ${p.order.length} photos with ${p.total} points`);
  }
  dirty = true;
}

function pushFeed(text) {
  feed.unshift({ text, at: Date.now() });
  feed = feed.slice(0, 15);
}

function shortSchool(s) { return String(s).replace(/^School of /i, ''); }

function rankedPlayers() {
  return [...players.values()].sort((a, b) => b.total - a.total || a.timeMs - b.timeMs || a.joinedAt - b.joinedAt);
}

function endGame() {
  const now = Date.now();
  for (const p of players.values()) {
    if (p.round && !p.round.done) finishRound(p, null, now - p.round.startedAt);
  }
  game.phase = 'ended';
  game.endedAt = now;
  dirty = true;
}

// ---------- Persistence (survives a server restart) ----------
// A restart during the event restores everyone. A save older than 3 hours, or made with a different
// set of photos, is ignored so a new day / new demo always starts fresh.
const RESTORE_WINDOW_MS = 3 * 60 * 60 * 1000;
let restoredInfo = null;
const photoSetKey = () => faculty.map((f) => f.file).sort().join('|');
function saveState() {
  if (!dirty) return;
  dirty = false;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(STATE_FILE + '.tmp', JSON.stringify({ savedAt: Date.now(), photoSet: photoSetKey(), game, players: [...players.values()], feed }));
    fs.renameSync(STATE_FILE + '.tmp', STATE_FILE);
  } catch (e) { console.error('save failed', e.message); }
}

function loadState() {
  try {
    const s = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    const ageMs = Date.now() - (s.savedAt || 0);
    if (ageMs > RESTORE_WINDOW_MS) { console.log('Previous game is older than 3 hours: starting fresh'); return; }
    if (s.photoSet !== photoSetKey()) { console.log('Photos have changed since the previous game: starting fresh'); return; }
    game = s.game; feed = s.feed || [];
    players = new Map(s.players.filter((p) => p.order.every(fileToFaculty)).map((p) => [p.id, p]));
    if (players.size || game.phase !== 'lobby') restoredInfo = { players: players.size, phase: game.phase, at: Date.now() };
    console.log(`Restored ${players.size} players (phase: ${game.phase})`);
  } catch { /* fresh start */ }
}

// ---------- HTTP ----------
const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '10kb' }));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'], maxAge: '5m' }));

let readyPromise = null;
function ensureReady() {
  if (!readyPromise) {
    readyPromise = loadFaculty().then(() => { loadState(); });
  }
  return readyPromise;
}
app.use((_req, _res, next) => { ensureReady().then(() => next()).catch(next); });

function auth(req, res, next) {
  const id = req.get('x-player-id') || req.query.pid;
  const token = req.get('x-player-token') || req.query.t;
  const p = id && players.get(String(id));
  if (!p || !token || !crypto.timingSafeEqual(Buffer.from(p.token), Buffer.from(String(token).padEnd(p.token.length).slice(0, p.token.length)))) {
    return res.status(401).json({ error: 'Please join again.' });
  }
  req.player = p;
  next();
}

function playerView(p) {
  closeRoundIfExpired(p);
  const now = Date.now();
  const ranked = rankedPlayers();
  const view = {
    phase: game.phase,
    name: p.name,
    school: p.school,
    total: p.total,
    correctCount: p.correctCount,
    rank: ranked.indexOf(p) + 1,
    players: ranked.length,
    photosTotal: p.order.length,
    photoNo: Math.min(p.idx + 1, p.order.length),
    finished: p.finished,
    rules: { maxFlips: MAX_FLIPS, base: BASE_POINTS, cost: FLIP_COST, seconds: CONFIG.secondsPerPhoto, grid: GRID },
    round: null,
  };
  const r = p.round;
  if (r) {
    view.round = {
      flips: r.flips,
      remainingMs: r.done ? 0 : Math.max(0, r.startedAt + ROUND_MS - now),
      done: r.done,
      correct: r.done ? r.correct : undefined,
      points: r.done ? r.points : undefined,
      answer: r.done ? r.answer : undefined,
      revealName: r.done ? fileToFaculty(p.order[p.idx]).name : undefined,
      potential: Math.max(0, BASE_POINTS - FLIP_COST * Math.max(0, r.flips.length - 1)),
    };
  }
  return view;
}

app.get('/api/config', (_req, res) => {
  res.json({ title: CONFIG.title, subtitle: CONFIG.subtitle, credit: CONFIG.credit, phase: game.phase,
    rules: { maxFlips: MAX_FLIPS, base: BASE_POINTS, cost: FLIP_COST, seconds: CONFIG.secondsPerPhoto, grid: GRID, photos: Math.min(CONFIG.photosPerPlayer, faculty.length) } });
});

app.post('/api/join', (req, res) => {
  const name = String(req.body.name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  const school = String(req.body.school || '').replace(/\s+/g, ' ').trim().slice(0, 50);
  if (name.length < 2) return res.status(400).json({ error: 'Please enter your name.' });
  if (school.length < 2) return res.status(400).json({ error: 'Please enter your school.' });
  if (game.phase === 'ended') return res.status(400).json({ error: 'The game has ended. Watch the big screen for results!' });
  if (players.size >= CONFIG.maxPlayers) return res.status(400).json({ error: 'The game is full.' });
  const p = newPlayer(name, school);
  players.set(p.id, p);
  dirty = true;
  res.json({ playerId: p.id, token: p.token });
});

app.get('/api/me', auth, (req, res) => res.json(playerView(req.player)));

// Start the next photo (or the first one).
app.post('/api/next', auth, (req, res) => {
  const p = req.player;
  closeRoundIfExpired(p);
  if (game.phase !== 'live') return res.status(400).json({ error: game.phase === 'lobby' ? 'Waiting for the host to start.' : 'The game has ended.' });
  if (p.finished) return res.json(playerView(p));
  if (p.round && !p.round.done) return res.json(playerView(p));   // already playing
  if (p.round && p.round.done) p.idx++;
  p.round = { startedAt: Date.now(), flips: [], done: false };
  dirty = true;
  res.json(playerView(p));
});

app.post('/api/flip', auth, (req, res) => {
  const p = req.player;
  closeRoundIfExpired(p);
  const r = p.round;
  const tile = Number(req.body.tile);
  if (!r || r.done) return res.status(400).json({ error: 'This photo is over.', state: playerView(p) });
  if (!Number.isInteger(tile) || tile < 0 || tile >= GRID * GRID) return res.status(400).json({ error: 'Invalid tile.' });
  if (r.flips.includes(tile)) return res.json(playerView(p));
  if (r.flips.length >= MAX_FLIPS) return res.status(400).json({ error: `Only ${MAX_FLIPS} tiles per photo.` });
  r.flips.push(tile);
  dirty = true;
  res.json(playerView(p));
});

app.post('/api/answer', auth, (req, res) => {
  const p = req.player;
  closeRoundIfExpired(p);
  const r = p.round;
  if (!r || r.done) return res.json(playerView(p));
  if (!r.flips.length) return res.status(400).json({ error: 'Flip at least one tile first.' });
  const answer = String(req.body.answer || '').slice(0, 60).trim();
  if (!answer) return res.status(400).json({ error: 'Type a name first.' });
  finishRound(p, answer, Date.now() - r.startedAt);
  res.json(playerView(p));
});

// Tile images: only tiles this player has flipped (or all, once the photo is over).
app.get('/api/tile/:n', auth, (req, res) => {
  const p = req.player;
  const r = p.round;
  const n = Number(req.params.n);
  if (!r || !(r.flips.includes(n) || r.done)) return res.status(403).end();
  const fac = fileToFaculty(p.order[p.idx]);
  res.set('Cache-Control', 'private, no-store').type('jpeg').send(fac.tiles[n]);
});

app.get('/api/photo', auth, (req, res) => {
  const p = req.player;
  if (!p.round || !p.round.done) return res.status(403).end();
  res.set('Cache-Control', 'private, no-store').type('jpeg').send(fileToFaculty(p.order[p.idx]).full);
});

// ---------- Big screen ----------
const qrCache = new Map();
function baseUrl(req) {
  return process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
}

app.get('/api/screen', async (req, res) => {
  const now = Date.now();
  for (const p of players.values()) closeRoundIfExpired(p, now);
  const joinUrl = baseUrl(req) + '/';
  if (!qrCache.has(joinUrl)) {
    qrCache.set(joinUrl, await QRCode.toDataURL(joinUrl, { margin: 1, width: 520, color: { dark: '#0d2b20', light: '#fffaf0' } }).catch(() => ''));
  }
  const ranked = rankedPlayers();
  const all = [...players.values()];
  res.json({
    title: CONFIG.title, subtitle: CONFIG.subtitle, credit: CONFIG.credit,
    phase: game.phase, startedAt: game.startedAt, endedAt: game.endedAt, serverNow: now,
    rules: { photos: Math.min(CONFIG.photosPerPlayer, faculty.length), seconds: CONFIG.secondsPerPhoto, maxFlips: MAX_FLIPS, base: BASE_POINTS, cost: FLIP_COST, grid: GRID },
    joinUrl, qr: qrCache.get(joinUrl),
    counts: {
      joined: all.length,
      playing: all.filter((p) => p.round && !p.finished).length,
      finished: all.filter((p) => p.finished).length,
    },
    recentJoins: all.sort((a, b) => b.joinedAt - a.joinedAt).slice(0, 24).map((p) => p.name),
    leaderboard: ranked.slice(0, 10).map((p, i) => ({
      rank: i + 1, name: p.name, school: shortSchool(p.school), total: p.total, correct: p.correctCount,
      done: Math.min(p.history.length, p.order.length), of: p.order.length,
    })),
    feed: feed.slice(0, 6).map((f) => f.text),
    gallery: game.phase === 'ended' ? faculty.map((f) => ({ id: f.id, name: f.name })) : [],
  });
});

app.get('/api/gallery/:id', (req, res) => {
  const f = facultyById.get(req.params.id);
  if (game.phase !== 'ended' || !f) return res.status(403).end();
  res.set('Cache-Control', 'public, max-age=600').type('jpeg').send(f.full);
});

// ---------- Host controls (PIN protected) ----------
const hostSessions = new Set();
function hostAuth(req, res, next) {
  const cookie = (req.get('cookie') || '').split(';').map((c) => c.trim()).find((c) => c.startsWith('host='));
  if (cookie && hostSessions.has(cookie.slice(5))) return next();
  res.status(401).json({ error: 'Host PIN required.' });
}

app.post('/api/host/login', (req, res) => {
  if (String(req.body.pin || '') !== HOST_PIN) return res.status(401).json({ error: 'Wrong PIN.' });
  const s = crypto.randomBytes(24).toString('hex');
  hostSessions.add(s);
  res.set('Set-Cookie', `host=${s}; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400${req.secure ? '; Secure' : ''}`);
  res.json({ ok: true });
});

app.get('/api/host/state', hostAuth, (req, res) => {
  const ranked = rankedPlayers();
  res.json({
    phase: game.phase, startedAt: game.startedAt, endedAt: game.endedAt, joinUrl: baseUrl(req) + '/', restored: restoredInfo,
    photos: faculty.length, photosPerPlayer: Math.min(CONFIG.photosPerPlayer, faculty.length),
    players: ranked.map((p, i) => ({
      id: p.id, rank: i + 1, name: p.name, school: p.school, total: p.total, correct: p.correctCount,
      done: p.history.length, of: p.order.length, finished: p.finished,
    })),
    faculty: faculty.map((f) => ({ name: f.name, file: f.file, extra: f.profile.aliasPhrases })),
  });
});

app.post('/api/host/start', hostAuth, (_req, res) => {
  if (game.phase === 'lobby') { game.phase = 'live'; game.startedAt = Date.now(); pushFeed('The game has begun. Good luck, everyone!'); dirty = true; }
  res.json({ ok: true, phase: game.phase });
});

app.post('/api/host/end', hostAuth, (_req, res) => {
  if (game.phase === 'live') endGame();
  res.json({ ok: true, phase: game.phase });
});

app.post('/api/host/reset', hostAuth, (req, res) => {
  if (req.body.confirm !== 'RESET') return res.status(400).json({ error: 'Type RESET to confirm.' });
  game = { phase: 'lobby', startedAt: null, endedAt: null };
  players = new Map(); feed = []; dirty = true; restoredInfo = null;
  res.json({ ok: true });
});

app.post('/api/host/remove', hostAuth, (req, res) => {
  players.delete(String(req.body.id)); dirty = true;
  res.json({ ok: true });
});

app.get('/api/host/results.csv', hostAuth, (_req, res) => {
  const rows = [['Rank', 'Name', 'School', 'Score', 'Correct', 'Photos played', 'Time (s)']];
  rankedPlayers().forEach((p, i) => rows.push([i + 1, p.name, p.school, p.total, p.correctCount, p.history.length, Math.round(p.timeMs / 1000)]));
  const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  res.set('Content-Disposition', 'attachment; filename="faculty-challenge-results.csv"').type('text/csv').send(csv);
});

app.get('/healthz', (_req, res) => res.send('ok'));

// Any unexpected error in a request: log it and answer, never stop the server.
app.use((err, _req, res, _next) => { console.error('Request error:', err && err.message); res.status(500).json({ error: 'Please try again.' }); });
process.on('unhandledRejection', (e) => console.error('Unhandled:', e && e.message));
process.on('uncaughtException', (e) => console.error('Uncaught:', e && e.message));

// ---------- Boot ----------
if (!process.env.VERCEL) {
  ensureReady().then(() => {
    setInterval(saveState, 3000);
    setInterval(() => { const now = Date.now(); for (const p of players.values()) closeRoundIfExpired(p, now); }, 5000);
    process.on('SIGTERM', () => { dirty = true; saveState(); process.exit(0); });
    app.listen(PORT, () => console.log(`Faculty Grid Challenge running on http://localhost:${PORT}  (host PIN: ${HOST_PIN === CONFIG.defaultHostPin ? CONFIG.defaultHostPin : 'set via HOST_PIN'})`));
  }).catch((e) => { console.error(e); process.exit(1); });
}

module.exports = app;
