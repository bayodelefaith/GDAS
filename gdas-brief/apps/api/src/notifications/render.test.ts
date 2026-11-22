import { describe, expect, it } from 'vitest';
import { ForbiddenTemplateFieldError, renderMessage, textToHtml } from './render';

const tpl = (
  body: string,
  allowed: string[] = ['PUBLIC', 'PERSONAL'],
  subject: string | null = null,
) => ({
  key: 'test.template',
  subject,
  body,
  allowedFieldClasses: allowed,
});

describe('rendering a message from a template', () => {
  it('fills the variables, in the subject and the body', () => {
    const r = renderMessage(
      tpl('Hello {{name}}, your code is {{code}}.', undefined, 'Hi {{name}}'),
      { name: 'Ade', code: '123' },
    );
    expect(r).toEqual({ subject: 'Hi Ade', body: 'Hello Ade, your code is 123.' });
  });

  it('prints a missing variable as nothing, and keeps characters like & and < as they are in plain text', () => {
    const r = renderMessage(tpl('A {{missing}}B {{what}}'), { what: 'Tom & Jerry <3' });
    expect(r.body).toBe('A B Tom & Jerry <3');
  });

  it('has the money, date and kg helpers', () => {
    const r = renderMessage(tpl('{{money total}} on {{date day}} for {{kg weight}}'), {
      total: '1234567.5',
      day: '2026-11-19',
      weight: '2.500',
    });
    expect(r.body).toBe('₦1,234,567.50 on 19 Nov 2026 for 2.5 kg');
  });

  it('works with blocks', () => {
    const r = renderMessage(
      tpl('{{#each items}}- {{name}}\n{{/each}}{{#if note}}Note: {{note}}{{/if}}'),
      {
        items: [{ name: 'Seed' }, { name: 'Feed' }],
        note: 'Thanks',
      },
    );
    expect(r.body).toBe('- Seed\n- Feed\nNote: Thanks');
  });
});

describe('the field-class guard (docs/modules/notifications §2)', () => {
  it('refuses a template that reads a cost field its classes do not allow', () => {
    expect(() => renderMessage(tpl('Cost was {{unitCost}}'), { unitCost: '5' })).toThrow(
      ForbiddenTemplateFieldError,
    );
    expect(() => renderMessage(tpl('Cost was {{unitCost}}'), { unitCost: '5' })).toThrow(
      /unitCost.*COST/,
    );
  });

  it('sees through helpers, blocks, subject lines and nested paths', () => {
    expect(() => renderMessage(tpl('{{money unitCost}}'), {})).toThrow(ForbiddenTemplateFieldError);
    expect(() => renderMessage(tpl('{{#each lines}}{{lineCost}}{{/each}}'), {})).toThrow(
      ForbiddenTemplateFieldError,
    );
    expect(() => renderMessage(tpl('fine', undefined, 'Profit {{profit}}'), {})).toThrow(
      ForbiddenTemplateFieldError,
    );
    expect(() => renderMessage(tpl('{{#if x}}{{margin}}{{/if}}'), {})).toThrow(
      ForbiddenTemplateFieldError,
    );
    expect(() => renderMessage(tpl('{{vendorPrice}}'), {})).toThrow(ForbiddenTemplateFieldError);
  });

  it('allows the field when the template is allowed that class', () => {
    expect(renderMessage(tpl('Cost {{unitCost}}', ['COST']), { unitCost: '5' }).body).toBe(
      'Cost 5',
    );
  });

  it('does not mind variables that carry no field class', () => {
    expect(renderMessage(tpl('{{total}} {{name}}'), { total: '5', name: 'x' }).body).toBe('5 x');
  });

  it('refuses before rendering anything, even if the variable was never supplied', () => {
    expect(() => renderMessage(tpl('Hello {{name}}. {{costPrice}}'), { name: 'Ade' })).toThrow(
      ForbiddenTemplateFieldError,
    );
  });
});

describe('the HTML part of an email', () => {
  it('escapes everything and keeps line breaks', () => {
    const html = textToHtml('Hi <b>Ade</b> & co\nSecond line "quoted"');
    expect(html).not.toContain('<b>');
    expect(html).toContain('&lt;b&gt;Ade&lt;/b&gt; &amp; co<br>');
    expect(html).toContain('&quot;quoted&quot;');
  });

  it('cannot be used to inject a script', () => {
    expect(textToHtml('<script>alert(1)</script>')).not.toContain('<script>');
  });
});
