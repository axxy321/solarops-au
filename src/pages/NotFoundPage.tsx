import React from 'react';
import { Link } from 'react-router-dom';
import { Logo } from '../components/Logo.tsx';

/** Proper 404 instead of silently bouncing unknown URLs to login/dashboard. */
export const NotFoundPage: React.FC<{ homeTo?: string; homeLabel?: string }> = ({
  homeTo = '/',
  homeLabel = 'Back to home',
}) => (
  <main className="mx-auto flex min-h-[60dvh] w-full max-w-xl flex-col items-center justify-center px-6 py-16 text-center">
    <Logo />
    <p className="mt-8 text-sm font-semibold uppercase tracking-wide text-slate-500">404</p>
    <h1 className="mt-2 text-2xl font-bold text-[#0B1F3A]">Page not found</h1>
    <p className="mt-2 text-sm leading-relaxed text-slate-600">
      The page you are looking for does not exist or may have moved. Check the link, or head back
      and try again.
    </p>
    <Link
      to={homeTo}
      className="mt-6 inline-flex min-h-11 items-center justify-center rounded-md bg-[#0B1F3A] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#132C4E]"
    >
      {homeLabel}
    </Link>
  </main>
);
