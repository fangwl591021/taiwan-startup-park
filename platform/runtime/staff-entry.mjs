// Dedicated employee entry. No database, secrets or public webhook bindings here.
const site='https://taiwan-startup-park-staff.fangwl591021.workers.dev';
const publicFiles=new Set(['/','/index.html','/app.js','/daily.js','/daily.css','/governance.js','/audit-center.js','/shared-inbox.js','/renewal-center.js','/security-center.js','/management-center.js','/app.css','/shared-inbox.css','/workbench.js','/platform-workspaces.js','/insights.js','/intake.js','/line-workspace.js','/monitor-console.js','/assistant','/assistant.html','/tsp-assistant.zip','/chat-demo','/chat-demo.html','/chat-demo.js','/panel.css','/assistant-version.json','/assistant.js','/assistant.css','/favicon.ico']);
export default {
 async fetch(req,env){
  const url=new URL(req.url),p=url.pathname;
  const deny=(status=404)=>Response.json({error:'未開放此入口'},{status,headers:{'Cache-Control':'no-store'}});
  if(url.origin!==site||p.includes('\\')||p.includes('//')||/^\/api\/(line\/webhook|demo|survey)(\/|$)/i.test(p))return deny();
  const read=['GET','HEAD'].includes(req.method);
  const panel=(p==='/api/staff-panel'||p==='/api/staff-panel-session')&&req.method==='POST'&&/^chrome-extension:\/\/[a-p]{32}$/.test(req.headers.get('origin')||'')&&req.headers.get('x-requested-with')==='tsp-panel';
  if(!read&&!panel&&(req.headers.get('origin')!==site||req.headers.get('x-requested-with')!=='tsp'))return deny(403);
  const headers=new Headers(req.headers);
  for(const key of ['cf-access-jwt-assertion','cf-access-authenticated-user-email','authorization','x-forwarded-host','x-original-url'])headers.delete(key);
  if(panel&&p==='/api/staff-panel')headers.delete('cookie');
  const forward=new Request(req,{headers});
  if(!p.startsWith('/api/')){
   if(!read)return deny(405);
   if(!publicFiles.has(p)){
    if(!p.startsWith('/platform/')&&!p.startsWith('/tutorial'))return deny();
    const check=await env.WORKSPACE.fetch(new Request(site+'/api/me',{headers}));
    if(!check.ok)return deny(401);
   }
  }
  const r=await env.WORKSPACE.fetch(forward);
  const out=new Headers(r.headers);
  out.set('X-Frame-Options','DENY');out.set('X-Content-Type-Options','nosniff');
  out.set('Referrer-Policy','same-origin');out.set('X-Robots-Tag','noindex, nofollow');
  if(!p.startsWith('/platform/'))out.set('Cache-Control','private, no-store');
  if(!out.has('Content-Security-Policy'))out.set('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  return new Response(r.body,{status:r.status,headers:out});
 }
};
