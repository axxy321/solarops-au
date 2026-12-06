import { describe, it, expect } from 'vitest';
import { createMarketingSendHandler, buildMarketingEmail } from '../server/marketingSend.ts';

const env = { CRON_SECRET:'secret123', SMTP_HOST:'smtpout.secureserver.net', SMTP_USER:'sales@ausolarops.website', SMTP_PASS:'x', SMTP_FROM:'SolarOps AU <sales@ausolarops.website>' } as NodeJS.ProcessEnv;
function mockRes(){ const r:any={statusCode:200,body:null}; r.status=(c:number)=>{r.statusCode=c;return r;}; r.json=(b:any)=>{r.body=b;return r;}; return r; }
const req=(auth:string|undefined,body:any)=>({headers:{authorization:auth},body} as any);

describe('marketing send endpoint',()=>{
  it('fails closed when CRON_SECRET unset',async()=>{
    const h=createMarketingSendHandler({env:{...env,CRON_SECRET:''},send:async()=>({sent:true,configured:true,id:'1'})});
    const r=mockRes(); await h(req('Bearer ',{to:'a@b.com',subject:'s',text:'t'}),r); expect(r.statusCode).toBe(503);
  });
  it('rejects missing/wrong bearer',async()=>{
    let called=false; const h=createMarketingSendHandler({env,send:async()=>{called=true;return{sent:true,configured:true,id:'1'};}});
    for(const a of [undefined,'Bearer wrong','secret123']){ const r=mockRes(); await h(req(a,{to:'a@b.com',subject:'s',text:'t'}),r); expect(r.statusCode).toBe(401); }
    expect(called).toBe(false);
  });
  it('validates to/subject/text',async()=>{
    const h=createMarketingSendHandler({env,send:async()=>({sent:true,configured:true,id:'1'})});
    for(const b of [{to:'bad',subject:'s',text:'t'},{to:'a@b.com',subject:'',text:'t'},{to:'a@b.com',subject:'s\nx',text:'t'},{to:'a@b.com',subject:'s',text:''},{to:'a@b.com',subject:'x'.repeat(201),text:'t'},{to:'a@b.com',subject:'s',text:'x'.repeat(20001)}]){
      const r=mockRes(); await h(req('Bearer secret123',b),r); expect(r.statusCode).toBe(422);
    }
  });
  it('sends via mocked transport with signature, opt-out, escaped html, returns messageId',async()=>{
    let msg:any; const h=createMarketingSendHandler({env,send:async(m)=>{msg=m;return{sent:true,configured:true,id:'msg-42',provider:'smtp'};}});
    const r=mockRes(); await h(req('Bearer secret123',{to:'info@example.com.au',subject:'Pilot',text:'Hi <b>team</b>\n\nSecond para'}),r);
    expect(r.statusCode).toBe(200); expect(r.body).toMatchObject({ok:true,messageId:'msg-42'});
    expect(msg.text).toContain('unsubscribe'); expect(msg.html).toContain('&lt;b&gt;team&lt;/b&gt;');
    expect(msg.html).toContain('logo-animated.gif'); expect(msg.html).toContain('background:#ffffff');
    expect(msg.html).toContain('sales@ausolarops.website');
  });
  it('does not duplicate opt-out',()=>{
    expect(buildMarketingEmail('Hi\n\nReply unsubscribe to opt out.').text.match(/unsubscribe/gi)).toHaveLength(1);
  });
});
