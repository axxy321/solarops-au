import { describe, it, expect, afterEach } from 'vitest';
import { emailSenderStatus } from '../src/shared/readiness.ts';
import { sendTransactionalEmail, __setSmtpTransportForTests } from '../server/integrations.ts';

const KEYS = ['SMTP_HOST','SMTP_PORT','SMTP_SECURE','SMTP_USER','SMTP_PASS','SMTP_FROM','RESEND_API_KEY','RESEND_FROM_EMAIL'];
const saved = Object.fromEntries(KEYS.map(k=>[k,process.env[k]]));
afterEach(()=>{ __setSmtpTransportForTests(null); for(const k of KEYS){ if(saved[k]===undefined) delete process.env[k]; else process.env[k]=saved[k]; }});

describe('SMTP email',()=>{
  it('readiness: smtp primary, customer ready',()=>{
    const s=emailSenderStatus({SMTP_HOST:'smtpout.secureserver.net',SMTP_USER:'sales@ausolarops.website',SMTP_PASS:'x',SMTP_FROM:'SolarOps AU <sales@ausolarops.website>',RESEND_API_KEY:'r'});
    expect(s.provider).toBe('smtp'); expect(s.smtpConfigured).toBe(true); expect(s.customerEmailReady).toBe(true); expect(s.ownerOnly).toBe(false);
  });
  it('readiness: resend owner-only fallback',()=>{
    const s=emailSenderStatus({RESEND_API_KEY:'r'});
    expect(s.provider).toBe('resend'); expect(s.customerEmailReady).toBe(false);
  });
  it('sends via mocked SMTP transport with attachments',async()=>{
    Object.assign(process.env,{SMTP_HOST:'smtpout.secureserver.net',SMTP_USER:'sales@ausolarops.website',SMTP_PASS:'x',SMTP_FROM:'SolarOps AU <sales@ausolarops.website>'});
    let msg:any; __setSmtpTransportForTests({sendMail:async(m)=>{msg=m;return{messageId:'smtp-1'};}});
    const r=await sendTransactionalEmail({to:'a@b.com',subject:'Invoice',html:'<p>hi</p>',attachments:[{filename:'i.pdf',content:Buffer.from('x')}]});
    expect(r).toMatchObject({sent:true,provider:'smtp',id:'smtp-1'});
    expect(msg.from).toContain('sales@ausolarops.website'); expect(msg.attachments[0].filename).toBe('i.pdf');
  });
  it('smtp failure does not silently fallback',async()=>{
    Object.assign(process.env,{SMTP_HOST:'h',SMTP_USER:'sales@ausolarops.website',SMTP_PASS:'x',RESEND_API_KEY:'r'});
    __setSmtpTransportForTests({sendMail:async()=>{throw new Error('smtp down');}});
    const r=await sendTransactionalEmail({to:'a@b.com',subject:'s',html:'h'});
    expect(r.sent).toBe(false); expect(r.provider).toBe('smtp');
  });
});
