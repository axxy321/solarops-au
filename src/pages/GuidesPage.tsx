import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { Logo } from '../components/Logo.tsx';
import { SkipLink } from '../components/SkipLink.tsx';
import { GUIDES, guideBySlug } from '../shared/guides.ts';
import { seoForPath } from '../lib/seo.ts';

// Guide dateModified is ISO (YYYY-MM-DD) in seo.ts; readers see a plain
// date, e.g. "8 December 2026". Same source as the sitemap lastmod and
// the Article JSON-LD, so the visible dateline cannot drift from them.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function formatModified(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d || m < 1 || m > 12) return iso;
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

const Shell: React.FC<{children: React.ReactNode}> = ({children}) => (
 <div className="min-h-screen bg-white text-slate-900">
  <SkipLink />
  <header className="border-b border-slate-200"><div className="mx-auto flex h-16 max-w-[1100px] items-center justify-between px-6">
   <Link to="/" aria-label="SolarOps AU home"><Logo /></Link>
   <nav className="flex gap-5 text-sm font-medium text-slate-600" aria-label="Guides navigation">
    <Link className="hover:text-[#0B1F3A]" to="/">Home</Link><Link className="hover:text-[#0B1F3A]" to="/guides">Guides</Link>
    <Link className="hover:text-[#0B1F3A]" to="/manual">Manual</Link><Link className="font-semibold text-[#0B1F3A]" to="/login">Sign In</Link>
   </nav></div></header>
  <main id="main-content" className="mx-auto max-w-[1100px] px-6 py-14">{children}</main>
  <footer className="border-t border-slate-200 py-8"><div className="mx-auto flex max-w-[1100px] flex-wrap gap-6 px-6 text-xs font-medium text-slate-600">
   <Link to="/">Home</Link><Link to="/manual">Manual</Link><Link to="/stc-trust">STC Maths</Link><Link to="/privacy">Privacy</Link><Link to="/terms">Terms</Link>
   <span>SolarOps AU · Built and operated from India · Pricing in AUD</span></div></footer>
 </div>);

export const GuidesPage: React.FC = () => (
 <Shell>
  <p className="text-xs font-semibold text-amber-700">Installer guides</p>
  <h1 className="mt-2 text-3xl font-bold tracking-tight text-[#0B1F3A]">Solar and battery installer guides</h1>
  <p className="mt-4 max-w-3xl leading-relaxed text-slate-600">Practical checklists for Australian solar and battery installers. SolarOps AU is built and operated from India; DNSP and STC submissions stay manual and no guide here guarantees CER or DNSP approval — verify current rules before relying on a checklist.</p>
  <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
   {GUIDES.map(g => (
    <article key={g.slug} className="rounded-xl border border-slate-200 p-5">
     <h2 className="font-bold text-[#0B1F3A]"><Link className="hover:underline" to={`/guides/${g.slug}`}>{g.title}</Link></h2>
     <p className="mt-2 text-sm leading-relaxed text-slate-600">{g.description}</p>
     <Link className="mt-4 inline-block text-sm font-semibold text-[#0B1F3A] underline underline-offset-4" to={`/guides/${g.slug}`}>Read guide</Link>
    </article>))}
  </div>
 </Shell>);

export const GuidePage: React.FC = () => {
 const { slug = '' } = useParams();
 const guide = guideBySlug(slug);
 if (!guide) return <Shell><h1 className="text-3xl font-bold text-[#0B1F3A]">Guide not found</h1><p className="mt-4 text-slate-600"><Link className="font-semibold underline" to="/guides">Browse all installer guides</Link></p></Shell>;
 const meta = seoForPath(`/guides/${slug}`);
 return (
  <Shell>
   <p className="text-xs font-semibold text-amber-700"><Link to="/guides">Installer guides</Link></p>
   <h1 className="mt-2 max-w-3xl text-3xl font-bold tracking-tight text-[#0B1F3A]">{guide.title}</h1>
   <p className="mt-4 max-w-3xl leading-relaxed text-slate-600">{guide.intro}</p>
   {meta.dateModified ? <p className="mt-3 text-xs font-medium text-slate-500">Last updated {formatModified(meta.dateModified)} — verify current CER and Solar Victoria rules before relying on this guide.</p> : null}
   {guide.sections.map(s => (
    <section key={s.heading} className="mt-10 border-t border-slate-200 pt-8">
     <h2 className="text-xl font-bold text-[#0B1F3A]">{s.heading}</h2>
     <ul className="mt-4 list-disc space-y-3 pl-6 text-sm leading-relaxed text-slate-700">{s.points.map(p => <li key={p}>{p}</li>)}</ul>
    </section>))}
   {guide.sources.length > 0 ? (
    <section aria-labelledby="official-sources" className="mt-12 border-t border-slate-200 pt-8">
     <h2 id="official-sources" className="text-xl font-bold text-[#0B1F3A]">Official sources</h2>
     <p className="mt-2 text-sm leading-relaxed text-slate-600">Verify the current rules at the official source before relying on this guide — these links open in a new tab.</p>
     <ul className="mt-4 space-y-3 text-sm leading-relaxed">
      {guide.sources.map(s => (
       <li key={s.url}><a className="font-semibold text-[#0B1F3A] underline underline-offset-4" href={s.url} target="_blank" rel="noreferrer">{s.label}</a></li>))}
     </ul>
    </section>) : null}
   {guide.related.length > 0 ? (
    <section aria-labelledby="related-guides" className="mt-12 border-t border-slate-200 pt-8">
     <h2 id="related-guides" className="text-xl font-bold text-[#0B1F3A]">Related guides</h2>
     <ul className="mt-4 space-y-3 text-sm leading-relaxed">
      {guide.related.map(slug => { const rel = guideBySlug(slug); if (!rel) return null;
       return <li key={slug}><Link className="font-semibold text-[#0B1F3A] underline underline-offset-4" to={`/guides/${rel.slug}`}>{rel.title}</Link><p className="mt-1 text-slate-600">{rel.description}</p></li>; })}
     </ul>
    </section>) : null}
   <div className="mt-12 rounded-xl border border-slate-200 bg-slate-50 p-6">
    <h2 className="font-bold text-[#0B1F3A]">Keep the evidence on the job record</h2>
    <p className="mt-2 text-sm leading-relaxed text-slate-600">SolarOps AU captures photos, serials, documents and sign-off in one job record and assembles the STC Agent Pack. Submission remains manual through your STC agent, REC Registry or DNSP portal.</p>
    <Link className="mt-4 inline-block text-sm font-semibold text-[#0B1F3A] underline underline-offset-4" to="/manual">Read the step-by-step manual</Link>
   </div>
  </Shell>);
};
