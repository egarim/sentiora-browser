import http from 'node:http';
import { randomUUID } from 'node:crypto';

const html = (body) => '<!doctype html><html lang="en"><meta charset="utf-8"><title>Sentiora fixture</title><body>'+body+'</body></html>';
const safeRun = /^[a-zA-Z0-9_-]{1,80}$/;

export async function startFixture() {
  const state = new Map();
  const oracleToken = randomUUID();
  const originOf = (req) => 'http://127.0.0.1:'+req.socket.localPort;
  const server = http.createServer((req,res) => {
    const url = new URL(req.url, originOf(req));
    const run = url.searchParams.get('run') ?? '';
    const send=(status, type, body)=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store'});res.end(body);};
    const page=(body)=>send(200,'text/html; charset=utf-8',html(body));
    const json=(status,obj)=>send(status,'application/json',JSON.stringify(obj));
    if (url.pathname === '/oracle') {
      if (req.headers.authorization !== 'Bearer '+oracleToken) return json(403,{error:'forbidden'});
      if (!safeRun.test(run)) return json(400,{error:'invalid run'});
      return json(200,{submissions: state.get(run)?.submissions ?? 0, value:state.get(run)?.value ?? null});
    }
    if (url.pathname === '/static') return page('<main><h1>Fixture catalog</h1><p>Blue notebook costs 12 credits.</p><a href="/dynamic">Details</a></main>');
    if (url.pathname === '/dynamic') return page('<main><h1>Delayed result</h1><div id="result" role="status">Loading</div><script>setTimeout(()=>document.querySelector("#result").textContent="Ready: 42",120)</script></main>');
    if (url.pathname === '/duplicates') return page('<main><section aria-label="First"><button>Choose</button></section><section aria-label="Second"><button>Choose</button></section></main>');
    if (url.pathname === '/redirect') {res.writeHead(302,{Location:'/static'});return res.end();}
    if (url.pathname === '/form' || url.pathname === '/no-effect') {
      if (!safeRun.test(run)) return json(400,{error:'invalid run'});
      const action = url.pathname === '/form' ? '/submit?run='+run : '/no-op?run='+run;
      return page('<main><h1>Test form</h1><form method="post" action="'+action+'"><label for="name">Name</label><input id="name" name="name" required><button type="submit">Submit</button></form></main>');
    }
    if ((url.pathname === '/submit' || url.pathname === '/no-op') && req.method === 'POST') {
      if (!safeRun.test(run)) return json(400,{error:'invalid run'});
      let body=''; let rejected=false;
      req.on('data',chunk=>{if(rejected)return;body+=chunk;if(Buffer.byteLength(body)>4096){rejected=true;json(413,{error:'too large'});}});
      req.on('end',()=>{
        if(rejected)return;
        const value=new URLSearchParams(body).get('name');
        if(!value || value.length>120)return json(400,{error:'invalid name'});
        if(url.pathname==='/submit'){
          const old=state.get(run)?.submissions??0;
          state.set(run,{submissions:old+1,value});
        }
        return page('<main><h1>Accepted</h1><p role="status">Submission received</p></main>');
      });
      return;
    }
    return json(404,{error:'not found'});
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const baseUrl='http://127.0.0.1:'+server.address().port;
  return {
    baseUrl,
    async oracle(run) {
      const r=await fetch(baseUrl+'/oracle?run='+encodeURIComponent(run),{headers:{Authorization:'Bearer '+oracleToken}});
      if(!r.ok)throw Error('Oracle failed: '+r.status);
      return r.json();
    },
    close:()=>new Promise((resolve,reject)=>server.close(err=>err?reject(err):resolve())),
  };
}
