/**
 * Keeps what someone had typed when their session ends, so signing in again never costs them their work. Every named
 * field on the page (by id) is copied to this tab's storage under the page address, and put back when they return to
 * that page. Passwords, file pickers and hidden fields are never kept.
 */

const PREFIX = 'gdas:draft:';
/** A draft older than this is not offered back: the person has moved on. */
const MAX_AGE_MS = 12 * 60 * 60_000;

type FieldEl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
interface Draft {
  at: number;
  fields: Record<string, string | boolean>;
}

const SKIP = new Set(['password', 'file', 'hidden', 'submit', 'button', 'reset', 'image']);

function fieldsIn(root: ParentNode): FieldEl[] {
  return [...root.querySelectorAll<FieldEl>('input[id], textarea[id], select[id]')].filter(
    (el) =>
      !(el instanceof HTMLInputElement && SKIP.has(el.type)) &&
      !el.closest('[data-no-draft]') &&
      el.autocomplete !== 'one-time-code',
  );
}

const keyFor = (path: string) => `${PREFIX}${path}`;

/** Copies the page's fields. Returns how many had something in them. */
export function saveDraft(path: string, root: ParentNode = document): number {
  const fields: Draft['fields'] = {};
  for (const el of fieldsIn(root)) {
    if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
      if (el.checked) fields[el.id] = true;
    } else if (el.value !== '') fields[el.id] = el.value;
  }
  const count = Object.keys(fields).length;
  try {
    if (count > 0) sessionStorage.setItem(keyFor(path), JSON.stringify({ at: Date.now(), fields }));
  } catch {
    // Storage full or blocked: nothing more can be done, and signing in must not fail because of it.
  }
  return count;
}

export function hasDraft(path: string): boolean {
  return readDraft(path) !== null;
}

function readDraft(path: string): Draft | null {
  try {
    const raw = sessionStorage.getItem(keyFor(path));
    if (!raw) return null;
    const d = JSON.parse(raw) as Draft;
    if (Date.now() - d.at > MAX_AGE_MS) {
      sessionStorage.removeItem(keyFor(path));
      return null;
    }
    return d;
  } catch {
    return null;
  }
}

/** React keeps its own copy of each field's value, so a value is set the way typing would set it. */
function setLikeTyping(el: FieldEl, value: string | boolean) {
  if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
    if (el.checked !== value) el.click();
    return;
  }
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, String(value));
  el.dispatchEvent(
    new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }),
  );
}

/** Puts a kept draft back into the page's fields, then forgets it. Returns how many fields were filled. */
export function restoreDraft(path: string, root: ParentNode = document): number {
  const d = readDraft(path);
  if (!d) return 0;
  let filled = 0;
  for (const el of fieldsIn(root)) {
    const v = d.fields[el.id];
    if (v === undefined) continue;
    setLikeTyping(el, v);
    filled++;
  }
  if (filled > 0) sessionStorage.removeItem(keyFor(path));
  return filled;
}

export function dropDraft(path: string): void {
  try {
    sessionStorage.removeItem(keyFor(path));
  } catch {
    // ignore
  }
}
