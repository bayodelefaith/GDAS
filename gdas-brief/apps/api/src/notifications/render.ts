import Handlebars from 'handlebars';
import { formatBusinessDate, formatNaira } from '@gdas/shared';
import { FIELD_NAME_CLASSES } from '../common/field-filter';

/** Raised when a template names a field its `allowedFieldClasses` does not cover (docs/modules/notifications §2). */
export class ForbiddenTemplateFieldError extends Error {
  constructor(
    readonly templateKey: string,
    readonly field: string,
    readonly fieldClass: string,
  ) {
    super(`Template ${templateKey} may not use "${field}" (${fieldClass}).`);
    this.name = 'ForbiddenTemplateFieldError';
  }
}

// An isolated Handlebars so nothing else in the process can change these helpers.
const hb = Handlebars.create();
const HELPERS = new Set(['money', 'date', 'kg', 'if', 'unless', 'each', 'with', 'lookup', 'log']);

hb.registerHelper('money', (v: unknown) =>
  v === undefined || v === null || v === '' ? '' : formatNaira(String(v)),
);
hb.registerHelper('date', (v: unknown) => {
  const s = String(v ?? '');
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? formatBusinessDate(s) : s;
});
hb.registerHelper('kg', (v: unknown) => {
  if (v === undefined || v === null || v === '') return '';
  const s = String(v);
  // "2.500" reads as "2.5", "3.000" as "3", "30" stays "30".
  const n = s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
  return `${n} kg`;
});

type Node = { type: string; [k: string]: unknown };

/** Every top-level variable a template reads, found in its syntax tree (helpers and block keywords are not variables). */
function referencedFields(source: string): Set<string> {
  const names = new Set<string>();
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    const n = node as Node;
    switch (n.type) {
      case 'Program':
        for (const s of (n.body as Node[]) ?? []) walk(s);
        return;
      case 'MustacheStatement':
      case 'SubExpression':
      case 'BlockStatement': {
        const path = n.path as Node & { parts?: string[]; data?: boolean; original?: string };
        const params = (n.params as Node[]) ?? [];
        // `{{name}}` and `{{#name}}…{{/name}}` read a variable. With arguments, or a known keyword, the path is a helper.
        if (params.length === 0 && !HELPERS.has(path.original ?? '')) walk(path);
        for (const p of params) walk(p);
        for (const h of Object.values(
          (n.hash as { pairs?: { value: Node }[] } | undefined)?.pairs ?? [],
        ))
          walk(h.value);
        if (n.program) walk(n.program);
        if (n.inverse) walk(n.inverse);
        return;
      }
      case 'PathExpression': {
        const p = n as unknown as { parts: string[]; data?: boolean; original: string };
        if (!p.data && p.parts[0] && !HELPERS.has(p.original)) names.add(p.parts[0]);
        return;
      }
      default:
        return;
    }
  };
  walk(hb.parse(source));
  return names;
}

export interface TemplateSource {
  key: string;
  subject: string | null;
  body: string;
  allowedFieldClasses: readonly string[];
}

/**
 * Fills a template. Refuses (before rendering anything) a template that reads a field whose class is not in the
 * template's `allowedFieldClasses`, so a cost or a vendor price can never be put into a message by editing a template.
 * Output is plain text: it is never HTML-escaped here, and `textToHtml` escapes it for the HTML part of an email.
 */
export function renderMessage(
  tpl: TemplateSource,
  vars: Record<string, unknown>,
): { subject: string | null; body: string } {
  for (const name of new Set([
    ...referencedFields(tpl.body),
    ...(tpl.subject ? referencedFields(tpl.subject) : []),
  ])) {
    const cls = FIELD_NAME_CLASSES[name];
    if (cls && !tpl.allowedFieldClasses.includes(cls))
      throw new ForbiddenTemplateFieldError(tpl.key, name, cls);
  }
  const fill = (s: string) => hb.compile(s, { noEscape: true })(vars);
  return { subject: tpl.subject ? fill(tpl.subject) : null, body: fill(tpl.body) };
}

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** The HTML part of an email: the plain text, escaped, with its line breaks kept. */
export function textToHtml(text: string): string {
  const escaped = text.replace(/[&<>"']/g, (c) => ESCAPES[c]!).replace(/\r?\n/g, '<br>\n');
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111">${escaped}</div>`;
}
