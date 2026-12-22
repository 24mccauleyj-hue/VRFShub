const fs = require('node:fs');

const missing = ['server.js', 'index.html', 'chat-api.js', 'chat.js', 'chat.html', 'chat.css']
  .filter((file) => !fs.existsSync(file));
if (missing.length) {
  console.log('Missing files:', missing.join(', '));
  process.exit(1);
}

function edit(file, find, replace, done) {
  const text = fs.readFileSync(file, 'utf8');
  if (text.includes(done)) return console.log('Already done:', done);
  if (!text.includes(find)) return console.log('NOT FOUND in ' + file + ':', find);
  fs.writeFileSync(file, text.replace(find, () => replace));
  console.log('Updated', file);
}

let find = 'const server = http.createServer(';
edit('server.js', find,
  "const createChat = require('./chat-api');\n" +
  'const handleChat = createChat({ getSession, isSameOrigin, getClientIp, readJsonBody, sendJson });\n\n' + find,
  "require('./chat-api')");

find = 'if (await handleBadges(request, response, requestUrl)) return;';
edit('server.js', find,
  find + '\n  if (await handleChat(request, response, requestUrl)) return;',
  'await handleChat(');

find = 'const publicFiles = new Map([';
edit('server.js', find,
  find + "\n  ['/chat', ['chat.html', 'text/html; charset=utf-8']]," +
  "\n  ['/chat.css', ['chat.css', 'text/css; charset=utf-8']]," +
  "\n  ['/chat.js', ['chat.js', 'text/javascript; charset=utf-8']],",
  "['/chat.js'");

find = '<a href="locker.html">Locker checker</a>';
edit('index.html', find, find + '\n      <a href="/chat">Live chat</a>', 'href="/chat"');