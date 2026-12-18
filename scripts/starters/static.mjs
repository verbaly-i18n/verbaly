// a plain static host: <folder> <port>, a folder answers with its index.html and a miss is a 404
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { URL } from 'node:url';

const [folder, port] = process.argv.slice(2);
const home = resolve(folder);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

createServer((request, response) => {
  const { pathname } = new URL(request.url, 'http://localhost');
  let file = resolve(join(home, decodeURIComponent(pathname)));
  if (file !== home && !file.startsWith(home + sep)) file = home;
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!existsSync(file)) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(response);
}).listen(Number(port));
