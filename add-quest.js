// Run once from your project folder:  node add-quest.js
const fs = require('node:fs');

const edits = [
  ['server.js', 'badgequest.png',
    /^([ \t]*)\["\/assets\/img\/badges\/beta\.png".*$/m,
    (line, indent) => `${line}\n${indent}["/assets/img/badges/badgequest.png", ["assets/img/badges/badgequest.png", "image/png"]],`],
  ['badges-api.js', "'quest'",
    /const ALLOWED = \[[^\]]*\];/,
    () => "const ALLOWED = ['dev', 'verified', 'beta', 'quest'];"],
  ['badges.js', 'quest:',
    /\bbeta:\s*\{[^}]*\}/,
    (beta) => `${beta},\n    quest:    { label: "Quest", tip: "This user completed the quests", src: BADGE_DIR + "badgequest.png" }`],
  ['owner.js', 'quest:',
    /\bbeta:\s*\{[^}]*\}/,
    (beta) => `${beta},\n    quest:    { label: "Quest", src: "assets/img/badges/badgequest.png" }`],
  ['chat.js', "quest: 'Quest'",
    /beta: 'Beta tester'/,
    (beta) => `${beta}, quest: 'Quest'`],
  ['chat.js', "'badgequest'",
    /`\/assets\/img\/badges\/\$\{key\}\.png`/,
    () => "`/assets/img/badges/${key === 'quest' ? 'badgequest' : key}.png`"],
];

const files = {};
const problems = [];
for (const [name, done, find, change] of edits) {
  try {
    files[name] ??= fs.readFileSync(name, 'utf8');
  } catch {
    problems.push(`${name}: file not found`);
    continue;
  }
  if (files[name].includes(done)) continue; // already added
  if (!find.test(files[name])) problems.push(`${name}: couldn't find the line to change`);
  else files[name] = files[name].replace(find, change);
}

if (problems.length) {
  console.log('Nothing was changed:\n' + problems.join('\n'));
  process.exit(1);
}
for (const [name, text] of Object.entries(files)) {
  if (!fs.existsSync(name + '.bak')) fs.copyFileSync(name, name + '.bak');
  fs.writeFileSync(name, text);
}
console.log('Quest badge added. Backups saved as .bak files.');
if (!fs.existsSync('assets/img/badges/badgequest.png')) console.log('Warning: assets/img/badges/badgequest.png is missing.');
