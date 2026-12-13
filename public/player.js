(() => {
  const $ = (id) => document.getElementById(id);
  const views = ['join', 'lobby', 'ready', 'round', 'result', 'done'];
  const store = {
    get() { try { return JSON.parse(localStorage.getItem('fgc-player') || 'null'); } catch { return null; } },
    set(v) { try { localStorage.setItem('fgc-player', JSON.stringify(v)); } catch { /* private mode */ } },
    clear() { try { localStorage.removeItem('fgc-player'); } catch { /* ignore */ } },
  };
  let me = store.get();          // { playerId, token }
  let state = null;              // last /api/me response
  let pollTimer = null, tickTimer = null, roundKey = null, busy = false;

  function show(v) { views.forEach((x) => $('v-' + x).classList.toggle('hidden', x !== v)); }
  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), 2600);
  }
  async function api(path, body) {
    const opts = { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' } };
    if (me) { opts.headers['x-player-id'] = me.playerId; opts.headers['x-player-token'] = me.token; }
    if (body) opts.body = JSON.stringify(body);
    const res = await fetch(path, opts);
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && me) { store.clear(); me = null; location.reload(); }
    if (!res.ok) { const e = new Error(data.error || 'Something went wrong'); e.data = data; throw e; }
    return data;
  }
  const authQ = () => `pid=${encodeURIComponent(me.playerId)}&t=${encodeURIComponent(me.token)}`;

  // ---------- join ----------
  async function initJoin() {
    const cfg = await fetch('/api/config').then((r) => r.json());
    $('credit').textContent = cfg.credit;
    $('r-photos').textContent = cfg.rules.photos;
    $('r-secs').textContent = cfg.rules.seconds + 's';
    $('r-tiles').textContent = cfg.rules.grid * cfg.rules.grid;
    const sel = $('school');
    show('join');
    $('joinBtn').onclick = async () => {
      $('joinErr').textContent = '';
      const name = $('name').value.trim(), school = sel.value.trim();
      if (name.length < 2) return ($('joinErr').textContent = 'Please enter your name.');
      if (school.length < 2) return ($('joinErr').textContent = 'Please enter your school.');
      $('joinBtn').disabled = true;
      try {
        me = await api('/api/join', { name, school });
        store.set(me);
        refresh();
      } catch (e) { $('joinErr').textContent = e.message; }
      $('joinBtn').disabled = false;
    };
  }

  // ---------- main state machine ----------
  async function refresh() {
    try { state = await api('/api/me'); } catch (e) { return schedule(4000); }
    render();
  }
  function schedule(ms) { clearTimeout(pollTimer); pollTimer = setTimeout(refresh, ms); }

  function render() {
    const s = state;
    clearTimeout(pollTimer);
    if (s.phase === 'lobby') {
      $('lobbyName').textContent = s.name.split(' ')[0];
      show('lobby'); return schedule(3000);
    }
    if (s.round && s.round.done && acknowledged !== s.photoNo) return renderResult();
    if (s.finished || s.phase === 'ended') return renderDone();
    if (!s.round) { // live, not yet started
      $('readyTitle').textContent = 'The game is live!';
      $('readySub').textContent = `${s.photosTotal} photos · ${s.rules.seconds} seconds each. The clock starts when you tap.`;
      $('startBtn').textContent = 'Show first photo';
      show('ready'); return;
    }
    if (!s.round.done) return renderRound();
    return renderResult();
  }
  let acknowledged = null; // photo number whose result the player has moved past

  // ---------- round ----------
  function renderRound() {
    const s = state, r = s.round;
    const key = `${s.photoNo}`;
    if (roundKey !== key) { roundKey = key; buildGrid(); $('answer').value = ''; $('roundErr').textContent = ''; }
    $('photoNo').textContent = `${s.photoNo}/${s.photosTotal}`;
    $('total').textContent = s.total;
    const used = r.flips.length, max = s.rules.maxFlips;
    $('dots').innerHTML = Array.from({ length: max }, (_, i) => `<span class="dot ${i < used ? 'used' : ''}"></span>`).join('');
    $('worth').textContent = r.potential;
    $('flipCost').innerHTML = used === 0 ? 'First flip is <b>free</b>' : used >= max ? '<b>No flips left</b>' : `Next flip <b>−${s.rules.cost}</b>`;
    const grid = $('grid');
    grid.classList.toggle('locked', used >= max);
    [...grid.children].forEach((tile, i) => {
      const flipped = r.flips.includes(i);
      if (flipped && !tile.classList.contains('flipped')) {
        tile.querySelector('img').src = `/api/tile/${i}?${authQ()}&k=${key}`;
        tile.classList.add('flipped');
      }
      tile.disabled = flipped || used >= max;
    });
    const canAnswer = used > 0;
    $('answer').disabled = !canAnswer; $('answerBtn').disabled = !canAnswer;
    $('answer').placeholder = canAnswer ? 'Type the name…' : 'Flip a tile first…';
    show('round');
    startTicker(r.remainingMs);
  }

  function buildGrid() {
    const n = state.rules.grid || 5;
    const g = $('grid'); g.innerHTML = '';
    g.style.gridTemplateColumns = `repeat(${n}, 1fr)`;
    g.classList.toggle('dense', n >= 6);
    for (let i = 0; i < n * n; i++) {
      const b = document.createElement('button');
      b.className = 'tile'; b.type = 'button'; b.setAttribute('aria-label', 'Tile ' + (i + 1));
      b.innerHTML = `<div class="tile-inner"><div class="tile-face tile-back">${i + 1}</div><div class="tile-face tile-front"><img alt=""></div></div>`;
      b.onclick = () => flip(i);
      g.appendChild(b);
    }
  }

  async function flip(i) {
    if (busy) return; busy = true;
    try { state = await api('/api/flip', { tile: i }); render(); if (state.round && !state.round.done && state.round.flips.length === 1) $('answer').focus({ preventScroll: true }); }
    catch (e) { if (e.data && e.data.state) { state = e.data.state; render(); } else toast(e.message); }
    busy = false;
  }

  async function submitAnswer() {
    const answer = $('answer').value.trim();
    if (!answer) return ($('roundErr').textContent = 'Type a name first.');
    if (busy) return; busy = true;
    $('answerBtn').disabled = true;
    try { state = await api('/api/answer', { answer }); render(); }
    catch (e) { $('roundErr').textContent = e.message; $('answerBtn').disabled = false; }
    busy = false;
  }
  $('answerBtn').onclick = submitAnswer;
  $('answer').addEventListener('keydown', (e) => { if (e.key === 'Enter') submitAnswer(); });

  function startTicker(remainingMs) {
    clearInterval(tickTimer);
    const end = Date.now() + remainingMs;
    const total = state.rules.seconds * 1000;
    const tick = () => {
      const left = Math.max(0, end - Date.now());
      const secs = Math.ceil(left / 1000);
      $('secs').textContent = secs;
      $('ring').style.strokeDashoffset = String(175.9 * (1 - left / total));
      $('timer').classList.toggle('warn', secs <= 10);
      if (left <= 0) { clearInterval(tickTimer); setTimeout(refresh, 2800); toast("Time's up!"); }
    };
    tick(); tickTimer = setInterval(tick, 250);
  }

  // ---------- result ----------
  function renderResult() {
    clearInterval(tickTimer);
    const s = state, r = s.round;
    $('resPhoto').src = `/api/photo?${authQ()}&k=${s.photoNo}`;
    const timedOut = !r.answer;
    $('verdict').textContent = r.correct ? 'Correct! 🎉' : timedOut ? "Time's up" : 'Not quite';
    $('verdict').className = 'verdict ' + (r.correct ? 'ok' : 'bad');
    $('revealName').textContent = r.revealName;
    $('yourAnswer').textContent = timedOut ? 'No answer given' : `You typed: “${r.answer}” · ${r.flips.length} tile${r.flips.length > 1 ? 's' : ''}`;
    $('resPts').textContent = '+' + r.points;
    $('resTotal').textContent = s.total;
    $('resRank').textContent = `${s.rank} of ${s.players}`;
    const last = s.photoNo >= s.photosTotal || s.phase === 'ended';
    $('nextBtn').textContent = last ? 'See my final score' : `Next photo (${s.photoNo + 1}/${s.photosTotal})`;
    $('nextBtn').disabled = false;
    show('result');
  }
  $('nextBtn').onclick = async () => {
    acknowledged = state.photoNo;
    if (state.photoNo >= state.photosTotal || state.phase === 'ended') return renderDone();
    $('nextBtn').disabled = true;
    try { state = await api('/api/next', {}); render(); } catch (e) { toast(e.message); refresh(); }
  };
  $('startBtn').onclick = async () => {
    $('startBtn').disabled = true;
    try { state = await api('/api/next', {}); render(); } catch (e) { toast(e.message); refresh(); }
    $('startBtn').disabled = false;
  };

  // ---------- done ----------
  function renderDone() {
    clearInterval(tickTimer);
    const s = state;
    const ended = s.phase === 'ended';
    $('doneTitle').textContent = ended ? 'Game over!' : 'All done!';
    $('doneSub').textContent = ended ? 'Final score' : 'Your score';
    $('doneTotal').textContent = s.total;
    $('doneCorrect').textContent = s.correctCount;
    $('doneFaces').textContent = s.correctCount === 1 ? 'face' : 'faces';
    $('doneRank').textContent = s.rank;
    $('donePlayers').textContent = s.players;
    $('doneWait').textContent = ended ? 'Results are on the big screen. Merry Christmas! 🎄' : 'Your rank updates live. Watch the big screen!';
    show('done');
    if (!ended) schedule(5000);
  }

  // ---------- boot ----------
  if (me) refresh(); else initJoin();
  document.addEventListener('visibilitychange', () => { if (!document.hidden && me) refresh(); });
})();
