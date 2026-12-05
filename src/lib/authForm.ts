/**
 * Login-form credential reading (round 3, bug 7).
 *
 * Browser autofill (password managers, saved credentials) fills the DOM
 * input values without reliably firing React's onChange, so the controlled
 * `email`/`password` state can lag behind what is actually displayed.
 * The first submit then sent a stale or empty password to Supabase and
 * came back "Invalid login credentials"; the second attempt worked once
 * the state had caught up. Reading the form's real values at submit time
 * removes that race.
 *
 * Pure function, no React dependency — covered by tests/round3.test.ts.
 */

/** Read credentials from the submitted form first, falling back to React state. */
export function readLoginCredentials(
  formData: FormData | null,
  fallback: { email: string; password: string },
): { email: string; password: string } {
  const formEmail = formData?.get('email');
  const formPassword = formData?.get('password');
  const email =
    typeof formEmail === 'string' && formEmail.trim() !== '' ? formEmail : fallback.email;
  const password =
    typeof formPassword === 'string' && formPassword !== '' ? formPassword : fallback.password;
  return { email: email.trim().toLowerCase(), password };
}
