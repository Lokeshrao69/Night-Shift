import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import { resolve } from 'node:path';
import { readdirSync } from 'node:fs';
import { child, directory, ensure, read } from './files.ts';
import { dashboard, type Shift } from './dashboard.ts';

const address = '127.0.0.1';
const csp = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'";
function assets(root:string) {
  const dist = directory(child(child(root,'console'),'dist'));
  const index = read(dist,'index.html',65536);
  ensure(index);
  const map = new Map<string,[string,string]>();
  map.set('/', ['text/html',index]);
  const dir = directory(child(dist,'assets'));
  for (const name of readdirSync(dir)) {
    if (!/^index-[\w-]{6,64}\.(css|js)$/.test(name) || !index.includes(`"/assets/${name}"`)) continue;
    const bytes = read(dir,name,2 << 20);
    ensure(bytes);
    map.set('/assets/'+name,[name.endsWith('.css')?'text/css':'text/javascript',bytes]);
  }
  ensure(map.size === 3);
  return map;
}
export function report(shift:Shift,format:string) {
  ensure(shift.done);
  const json = JSON.stringify(shift,null,2);
  const escape = (s:string) => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  if (format === 'html') return ['text/html',`<!doctype html><html lang="en"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'"><title>Morning Report</title><h1>Morning Report</h1><p>${escape(shift.summary)}</p><pre>${escape(json)}</pre></html>`];
  if (format === 'md') return ['text/markdown',`# Morning Report\n\n${shift.summary}\n\n\x60\x60\x60json\n${json.replaceAll('`','\\u0060')}\n\x60\x60\x60\n`];
  return ['application/json',json];
}
function allowed(req:IncomingMessage) {
  const port = req.socket.localPort;
  const host = `${address}:${port}`;
  const origin = `http://127.0.0.1:${port}`;
  const h = req.headersDistinct;
  return h.host?.length === 1 && h.host[0] === host && (!h.origin || h.origin.length === 1 && h.origin[0] === origin) &&
    (!h['sec-fetch-site'] || ['same-origin','none'].includes(h['sec-fetch-site'][0])) && !h['transfer-encoding'] && !h['content-length'];
}
export function server(root:string,token:string) {
  const files = assets(root);
  return createServer({maxHeaderSize:8192,requestTimeout:10000,headersTimeout:5000},async (req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Security-Policy',csp);
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('Cross-Origin-Opener-Policy','same-origin');
    res.setHeader('X-Frame-Options','DENY');
    function send(code:number,type='text/plain',body='') {
      res.writeHead(code,{'Content-Type':type+'; charset=utf-8'});
      res.end(body);
    }
    try {
      if (req.method !== 'GET') return send(405);
      if (!allowed(req)) return send(403);
      const path = req.url ?? '';
      const asset = files.get(path);
      if (asset) return send(200,...asset);
      const match = /^\/api\/snapshot(?:\/([0-9a-f]{24})(?:\/report\.(html|md|json))?)?$/.exec(path);
      if (!match) return send(404);
      const actual = Buffer.from(req.headers.authorization ?? ''), expected = Buffer.from('Bearer '+token);
      if (req.headersDistinct.authorization?.length !== 1 || actual.length !== expected.length || !timingSafeEqual(actual,expected)) return send(401);
      const data = await dashboard(root,token,match[1]);
      if (match[2]) {
        if (!data.shift?.done) return send(409);
        const [mime,body] = report(data.shift,match[2]);
        res.setHeader('Content-Disposition',`attachment; filename="morning.${match[2]}"`);
        return send(200,mime,body);
      }
      send(200,'application/json',JSON.stringify(data));
    } catch { send(503); }
  });
}
if (import.meta.main) {
  const root = resolve(import.meta.dirname,'..');
  process.chdir(root);
  const token = randomBytes(32).toString('hex');
  const app = server(root,token);
  app.listen(0,address,()=>{
    const a = app.address();
    ensure(a && typeof a !== 'string');
    console.log(`http://${address}:${a.port}/#${token}`);
  });
}
