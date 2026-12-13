// Name matching: decides whether a typed answer identifies the target faculty.
// Accepts any case, with or without titles (Dr, Fr, Sir, Madam...), initials optional,
// any word order, small spelling mistakes, and nicknames listed in faculty.json.

const TITLES = new Set([
  'dr', 'doctor', 'dr.', 'prof', 'professor', 'fr', 'father', 'rev', 'reverend', 'revd',
  'mr', 'mrs', 'ms', 'miss', 'mister', 'sir', 'sirr', 'sar', 'saar', 'madam', 'madame', 'mam',
  'maam', 'mem', 'maim', 'mamm', 'ji', 'sri', 'shri', 'smt', 'teacher', 'sister', 'sr',
  'brother', 'br', 'achan', 'achen', 'acha', 'chechi', 'chetta', 'chettan', 'anna', 'akka',
  'garu', 'avargal', 'the', 'is', 'it', 'its', 'this', 'he', 'she', 'our', 'dean', 'hod',
]);

function normalize(text) {
  return String(text || '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function stripTitles(tokens) {
  return tokens.filter((t) => !TITLES.has(t));
}

// Damerau-Levenshtein (optimal string alignment) distance.
function distance(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...new Array(n).fill(0)]);
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[m][n];
}

function allowedTypos(len) {
  if (len <= 3) return 0;
  if (len <= 5) return 1;
  return 2;
}

// Build the matching profile for one faculty member.
function buildProfile(displayName, extraAliases = []) {
  const tokens = stripTitles(normalize(displayName));
  const main = tokens.filter((t) => t.length >= 2);
  const initials = tokens.filter((t) => t.length === 1);
  const aliasPhrases = extraAliases.map((a) => stripTitles(normalize(a)).join(' ')).filter(Boolean);
  const aliasWords = new Set();
  aliasPhrases.forEach((p) => p.split(' ').forEach((w) => w.length >= 2 && aliasWords.add(w)));
  return { displayName, main, initials, aliasPhrases, aliasWords: [...aliasWords] };
}

function tokenScore(tok, profile) {
  // Best (lowest) distance of a typed token to this profile's words; Infinity if not within typo budget.
  let best = Infinity;
  for (const w of [...profile.main, ...profile.aliasWords]) {
    const dist = distance(tok, w);
    const budget = Math.min(allowedTypos(w.length), allowedTypos(tok.length));
    if (dist <= budget && dist < best) best = dist;
  }
  return best;
}

function isInitialsToken(tok, profile) {
  if (!profile.initials.length) return false;
  if (tok.length === 1) return profile.initials.includes(tok);
  // "kc" for "K C", "mn" for "M N"
  return tok.length <= profile.initials.length && profile.initials.join('').includes(tok);
}

/**
 * @param {string} answer   what the player typed
 * @param {object} target   profile of the correct faculty
 * @param {object[]} pool   profiles of everyone in the game (for ambiguity checks)
 */
function isCorrect(answer, target, pool) {
  const tokens = stripTitles(normalize(answer));
  if (!tokens.length) return false;
  const joined = tokens.join('');
  const phrase = tokens.join(' ');

  // Nicknames / alternative names given by the organiser.
  const phraseBest = (prof) => Math.min(
    ...[...prof.aliasPhrases, prof.main.join(' '), ...prof.main].map((x) => distance(phrase, x)));
  for (const p of target.aliasPhrases) {
    const dist = distance(phrase, p);
    if (dist <= allowedTypos(p.replace(/ /g, '').length)) {
      const othersBest = Math.min(...pool.filter((q) => q !== target).map(phraseBest), Infinity);
      if (othersBest > dist) return true;
    }
  }

  // Typed without spaces, e.g. "jobythomas" or "thomasjoby".
  if (tokens.length === 1 && target.main.length >= 2) {
    const fwd = target.main.join(''), rev = [...target.main].reverse().join('');
    if (distance(joined, fwd) <= allowedTypos(fwd.length) || distance(joined, rev) <= allowedTypos(rev.length)) return true;
  }

  let distinctiveHit = false;
  for (const tok of tokens) {
    if (isInitialsToken(tok, target)) continue;
    const mine = tokenScore(tok, target);
    if (mine === Infinity) return false; // a word that is not part of this person's name
    // If this word fits somebody else in the game strictly better, it is the wrong person.
    const othersBest = Math.min(...pool.filter((p) => p !== target).map((p) => tokenScore(tok, p)), Infinity);
    if (othersBest < mine) return false;
    // A word shared with another faculty (e.g. "Thomas") cannot identify the person on its own.
    if (othersBest > mine) distinctiveHit = true;
  }
  return distinctiveHit;
}

module.exports = { normalize, distance, buildProfile, isCorrect };
