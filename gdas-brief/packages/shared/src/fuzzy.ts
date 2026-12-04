import { z } from 'zod';

/**
 * "Did you mean …?" for searches that found nothing: the known name closest to what was typed, allowing for a typo or
 * two (a missing, extra, wrong or swapped letter). Pure, so it is easy to test and can run on the server or in the page.
 */

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Edit distance where swapping two neighbouring letters counts as one typo (optimal string alignment). */
export function typoDistance(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const d: number[][] = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
    }
  }
  return d[m]![n]!;
}

/** How many typos a word of this length may have and still count as meant: 1 up to 5 letters, 2 above. */
const allowed = (len: number) => (len <= 2 ? 0 : len <= 5 ? 1 : 2);

/**
 * The closest candidate to `term`, or null when nothing is close enough or the term already matches one. Each word typed
 * is matched against the words of each candidate (so "maze seed" finds "Maize seed (25 kg bag)"); the candidate with the
 * fewest typos wins, ties going to the shorter name.
 */
export function closestMatch(term: string, candidates: readonly string[]): string | null {
  const words = norm(term).split(' ').filter(Boolean);
  if (words.length === 0) return null;
  let best: { name: string; cost: number } | null = null;
  for (const name of candidates) {
    const parts = norm(name).split(' ').filter(Boolean);
    if (parts.length === 0) continue;
    let cost = 0;
    let ok = true;
    for (const w of words) {
      let wordBest = Infinity;
      for (const p of parts) {
        // A typed word may be the start of a longer word ("fert" for "fertiliser").
        const target = p.length > w.length + 2 ? p.slice(0, w.length) : p;
        wordBest = Math.min(wordBest, typoDistance(w, target));
        if (wordBest === 0) break;
      }
      if (wordBest > allowed(w.length)) {
        ok = false;
        break;
      }
      cost += wordBest;
    }
    if (!ok || cost === 0) {
      // cost 0 means the term already matches this name: the search would have found it, so it is no suggestion.
      if (ok && cost === 0) return null;
      continue;
    }
    if (!best || cost < best.cost || (cost === best.cost && name.length < best.name.length))
      best = { name, cost };
  }
  return best?.name ?? null;
}

/** What was searched for, when asking for a "did you mean". */
export const suggestQuerySchema = z.object({ q: z.string().trim().min(2).max(100) }).strict();
