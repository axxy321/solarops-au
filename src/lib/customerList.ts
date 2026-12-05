import type { Customer } from '../shared/types.ts';

// --- Optimistic customer-list updates (round 4, bug 2) --------------------
// A customer mutation used to show its effect only after the refetch
// returned (2-3 s on a cold serverless function), so the list still showed
// the old value for seconds after saving — long enough to look broken.
// These pure helpers apply the server's returned record to the list
// immediately; the page still refetches in the background to reconcile.
// No data is invented: the record applied is the one the server returned
// (or, as a fallback, the validated form values merged onto the old row).

export function applyCustomerUpdate(list: Customer[], updated: Customer): Customer[] {
  return list.map((c) => (c.id === updated.id ? updated : c));
}

export function applyCustomerCreate(list: Customer[], created: Customer): Customer[] {
  return [created, ...list.filter((c) => c.id !== created.id)];
}

export function applyCustomerDelete(list: Customer[], id: string): Customer[] {
  return list.filter((c) => c.id !== id);
}
