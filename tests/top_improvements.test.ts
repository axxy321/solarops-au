import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { GUIDES } from '../src/shared/guides.ts';
import { seoForPath } from '../src/lib/seo.ts';
import { validateCustomerCsv, validateJobCsv } from '../src/shared/csvImport.ts';
import { buildStcHandoffDraft, stcHandoffMailto } from '../src/shared/stcHandoff.ts';
const read=(p:string)=>fs.readFileSync(path.join(process.cwd(),p),'utf8');

describe('top improvements',()=>{
 it('guides hub: 3 honest guides, seo + sitemap + routes',()=>{
   for (const slug of ['battery-stc-evidence-checklist','cer-photo-labelling-guide','dnsp-tracking-guide'])
     expect(GUIDES.map(g=>g.slug)).toContain(slug);
   for(const g of GUIDES){ expect(seoForPath(`/guides/${g.slug}`).robots).toContain('index, follow');
     expect(seoForPath(`/guides/${g.slug}`).canonical).toBe(`https://www.ausolarops.website/guides/${g.slug}`);
     expect(read('public/sitemap.xml')).toContain(`<loc>https://www.ausolarops.website/guides/${g.slug}</loc>`); }
   expect(seoForPath('/guides').canonical).toBe('https://www.ausolarops.website/guides');
   expect(read('src/App.tsx').match(/\/guides\/:slug/g)).toHaveLength(3);
   expect(read('src/pages/LandingPage.tsx')).toContain('to="/guides"');
   const all=JSON.stringify(GUIDES); expect(all).toContain('does not auto-submit'); expect(all).not.toMatch(/guarantee[sd]? (CER )?acceptance(?!.*cannot)/i);
 });
 it('prerender script covers public pages and build runs it',async ()=>{
   // Round 27: guide/manual/stc-trust entries are generated, so route
   // coverage is asserted on the generated pages, not script literals.
   const { PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
   const routes=(PRERENDER_PAGES as Array<{route:string}>).map(p=>p.route);
   for(const r of ['/','/manual','/stc-trust','/privacy','/terms','/guides',...GUIDES.map(g=>`/guides/${g.slug}`)])
     expect(routes).toContain(r);
   const s=read('scripts/prerender-public.mjs');
   expect(s).toContain('data-prerendered'); expect(s).toContain('operated from India');
   expect(JSON.parse(read('package.json')).scripts.build).toContain('prerender-public.mjs');
   const rewrites=JSON.parse(read('vercel.json')).rewrites.map((r:any)=>r.source);
   expect(rewrites).toEqual(expect.arrayContaining(['/manual','/guides','/guides/:slug']));
 });
 it('Pylon/OpenSolar-style customer headers map and validate',()=>{
   const csv='Customer Name,Contact Email,Mobile Number,Installation Address,City,State,Postal Code,Comments\nAda Lovelace,ADA@example.com,0400000000,1 Test St,Sydney,New South Wales,2000,From export';
   const p=validateCustomerCsv(csv); expect(p.headerErrors).toEqual([]); expect(p.valid).toHaveLength(1);
   expect(p.valid[0].data).toMatchObject({first_name:'Ada',last_name:'Lovelace',email:'ada@example.com',state:'NSW',postcode:'2000',address:'1 Test St'});
 });
 it('Pylon/OpenSolar-style job headers map and validate',()=>{
   const csv='Contact Email,Property Address,City,State,Zip,Distributor,Phases,System Size kW\nada@example.com,1 Test St,Sydney,New South Wales,2000,Ausgrid,Three phase,6.6kW';
   const p=validateJobCsv(csv,{knownCustomerEmails:['ada@example.com']});
   expect(p.headerErrors).toEqual([]); expect(p.valid).toHaveLength(1);
   expect(p.valid[0].data).toMatchObject({site_address:'1 Test St',state:'NSW',dnsps_name:'Ausgrid',phase_type:'THREE',existing_system_kw:6.6});
 });
 it('STC handoff draft is honest, lists blockers, never sends',()=>{
   const d=buildStcHandoffDraft({jobNumber:'SO-1001',customerName:'Test Customer',claimType:'BOTH',blockers:['Missing battery labelling photo']});
   expect(d.ready).toBe(false); expect(d.body).toContain('Missing battery labelling photo');
   expect(d.body).toContain('STC-Agent-Pack-SO-1001.zip'); expect(stcHandoffMailto(d)).toContain('mailto:?subject=');
   const ok=buildStcHandoffDraft({jobNumber:'SO-1002'}); expect(ok.ready).toBe(true);
   expect(ok.body).toContain('does not guarantee CER acceptance');
   expect(read('src/components/job/JobInstallStcTab.tsx')).toContain('SolarOps does not send this');
 });
});
