import Handlebars from 'handlebars';
import {
  INVOICE_TEMPLATE,
  DELIVERY_NOTE_TEMPLATE,
  GOODS_RECEIVED_TEMPLATE,
  PRESCRIPTION_TEMPLATE,
  PAYMENT_RECEIPT_TEMPLATE,
  PAYSLIP_TEMPLATE,
  REPORT_TEMPLATE,
  SUPPLY_ORDER_TEMPLATE,
  SUMMARY_PACK_TEMPLATE,
  PURCHASE_ORDER_TEMPLATE,
  RECEIPT_TEMPLATE,
  STATEMENT_TEMPLATE,
} from './templates';

export type TemplateName =
  | 'RECEIPT'
  | 'PAYMENT_RECEIPT'
  | 'INVOICE'
  | 'STATEMENT'
  | 'PURCHASE_ORDER'
  | 'GOODS_RECEIVED'
  | 'PRESCRIPTION'
  | 'DELIVERY_NOTE'
  | 'PAYSLIP'
  | 'SUMMARY_PACK'
  | 'REPORT'
  | 'SUPPLY_ORDER';

const SOURCES: Record<TemplateName, string> = {
  RECEIPT: RECEIPT_TEMPLATE,
  PAYMENT_RECEIPT: PAYMENT_RECEIPT_TEMPLATE,
  INVOICE: INVOICE_TEMPLATE,
  STATEMENT: STATEMENT_TEMPLATE,
  PURCHASE_ORDER: PURCHASE_ORDER_TEMPLATE,
  GOODS_RECEIVED: GOODS_RECEIVED_TEMPLATE,
  PRESCRIPTION: PRESCRIPTION_TEMPLATE,
  DELIVERY_NOTE: DELIVERY_NOTE_TEMPLATE,
  PAYSLIP: PAYSLIP_TEMPLATE,
  SUMMARY_PACK: SUMMARY_PACK_TEMPLATE,
  REPORT: REPORT_TEMPLATE,
  SUPPLY_ORDER: SUPPLY_ORDER_TEMPLATE,
};

// An isolated Handlebars so nothing else in the process can add helpers to, or change, these templates.
const hb = Handlebars.create();
const compiled = new Map<TemplateName, HandlebarsTemplateDelegate>();

/**
 * Fills a template with already-formatted data. Pure: no I/O. Values are HTML-escaped. Handlebars' strict mode is not
 * used because the templates have optional parts (logo, customer, credit); the tests render every template with full
 * and minimal data and check the output instead.
 */
export function renderTemplate(name: TemplateName, data: Record<string, unknown>): string {
  let fn = compiled.get(name);
  if (!fn) {
    fn = hb.compile(SOURCES[name], { noEscape: false });
    compiled.set(name, fn);
  }
  return fn(data);
}
