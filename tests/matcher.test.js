// Run: node tests/matcher.test.js
const path = require('path');
const fs = require('fs');
const { buildProfile, isCorrect } = require('../lib/matcher');

const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'game-data', 'faculty.json'), 'utf8'));
const pool = cfg.faculty.map((f) => buildProfile(f.name, f.alsoAccept));
const byName = Object.fromEntries(pool.map((p) => [p.displayName, p]));

const cases = [
  // [target, answer, expected]
  ['Dr Joby Thomas', 'joby', true],
  ['Dr Joby Thomas', 'Joby sir', true],
  ['Dr Joby Thomas', 'Dr Joby', true],
  ['Dr Joby Thomas', 'Dr Joby Thomas', true],
  ['Dr Joby Thomas', 'jOBY tHOMAS', true],
  ['Dr Joby Thomas', 'JOBY THOMAS SIR', true],
  ['Dr Joby Thomas', 'Thomas Joby', true],
  ['Dr Joby Thomas', 'jobythomas', true],
  ['Dr Joby Thomas', 'Jobi', true],
  ['Dr Joby Thomas', 'Dr. Joby Thomas.', true],
  ['Dr Joby Thomas', 'Thomas', false],
  ['Dr Joby Thomas', 'Shinto Thomas', false],
  ['Dr Joby Thomas', 'sir', false],
  ['Dr Joby Thomas', '', false],
  ['Dr Vinay M', 'Vinay', true],
  ['Dr Vinay M', 'vinay m', true],
  ['Dr Vinay M', 'Vinay sir', true],
  ['Dr Vinay M', 'M', false],
  ['Dr Vinay M', 'Vineeth', false],
  ['Dr Vineeth M', 'Vineeth', true],
  ['Dr Vineeth M', 'vinith sir', true],
  ['Dr Vineeth M', 'Vinay', false],
  ['Liji', 'Liji', true],
  ['Liji', 'liji miss', true],
  ['Liji', 'Liji madam', true],
  ['Liji', 'LIJY', true],
  ['Liji', 'Biju', false],
  ['Dr Teena Jose', 'Teena', true],
  ['Dr Teena Jose', 'Teena maam', true],
  ['Dr Teena Jose', 'Tina', true],
  ['Dr Teena Jose', 'Reena', false],
  ['Reena', 'Reena', true],
  ['Reena', 'Teena', false],
  ['Reena', 'Reena mam', true],
  ['Dr Fr Benny Thomas', 'Fr Benny', true],
  ['Dr Fr Benny Thomas', 'Father Benny', true],
  ['Dr Fr Benny Thomas', 'Benny Achan', true],
  ['Dr Fr Benny Thomas', 'Benny', true],
  ['Dr Fr Biju K C', 'Fr Biju', true],
  ['Dr Fr Biju K C', 'Biju KC', true],
  ['Dr Fr Biju K C', 'biju k c', true],
  ['Dr Fr Biju K C', 'KC', false],
  ['Dr Rajashekar D', 'Rajashekhar sir', true],
  ['Dr Rajashekar D', 'Rajasekhar', true],
  ['Dr Raghunandan G', 'Raghu sir', true],
  ['Dr Raghunandan G', 'Raghunandan', true],
  ['Dr Subramani R', 'Subramani sir', true],
  ['Dr Sushin M', 'Sushin', true],
  ['Dr Shinto Thomas', 'Shinto sir', true],
  ['Dr Nirmala M N', 'Nirmala mam', true],
  ['Dr Nirmala M N', 'Nirmala M N', true],
  ['Ancy', 'Ancy miss', true],
  ['Dayana', 'Diana', true],
  ['Dayana', 'Dayana mam', true],
  ['Dr Chippy Mohan', 'Chippy', true],
  ['Dr Chippy Mohan', 'chippy mam', true],
  ['Dr Chippy Mohan', 'Dr Chippy Mohan', true],
  ['Dr Chippy Mohan', 'Mohan', true],
  ['Dr Rashmi B H', 'Rashmi', true],
  ['Dr Rashmi B H', 'Rashmi BH', true],
  ['Dr Rashmi B H', 'rashmi b h madam', true],
  ['Dr Rashmi B H', 'Reshmi', true],
  ['Dr Rashmi B H', 'Reena', false],
  ['Dr Shrinivas', 'Shrinivas sir', true],
  ['Dr Shrinivas', 'Srinivas', true],
  ['Dr Shrinivas', 'Dr Srinivasa', true],
  ['Joseph', 'Joseph', true],
  ['Joseph', 'joseph sir', true],
  ['Joseph', 'Josef', true],
  ['Joseph', 'Jose', false],
  ['Joseph', 'Joby', false],
  ['Dr Joby Thomas', 'Joseph', false],
  ['Dr Teena Jose', 'Jose', true],
  ['Sminu', 'Sminu', true],
  ['Sminu', 'SMINU SIR', true],
  ['Sminu', 'Sinu', true],
  ['Sminu', 'Shinto', false],
];

let fail = 0;
for (const [t, a, exp] of cases) {
  const got = isCorrect(a, byName[t], pool);
  if (got !== exp) { fail++; console.log(`FAIL  target=${t}  answer="${a}"  expected=${exp} got=${got}`); }
}
console.log(`${cases.length - fail}/${cases.length} name-matching checks passed`);
process.exit(fail ? 1 : 0);
