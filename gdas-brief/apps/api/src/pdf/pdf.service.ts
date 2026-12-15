import { Inject, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectQueue } from '@nestjs/bullmq';
import { ErrorCode, QueueName, type ReportQuery, Role } from '@gdas/shared';
import type { Queue } from 'bullmq';
import { AuditService } from '../audit/audit.service';
import { loadAuthUser } from '../auth/auth-user.loader';
import { locationScope } from '../authz/abilities';
import { inPoScope, isBuyer } from '../purchasing/po-scope';
import { AppError } from '../common/app-error';
import { APP_ENV } from '../config/app-config.module';
import type { Env } from '../config/env';
import { FILE_STORAGE, type FileStorage } from '../files/file-storage';
import type { AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MAX_ATTEMPTS } from '../queues/backoff';
import { DocumentDataService } from './document-data.service';
import { PDF_RENDERER, type PdfRenderer } from './pdf-renderer';
import { encryptPdf } from './qpdf';
import { renderTemplate } from './render';
import { reportDocument } from './report-document';
import { ReportsService } from '../reports/reports.service';

export type DocumentKind =
  | 'RECEIPT'
  | 'PAYMENT_RECEIPT'
  | 'INVOICE'
  | 'STATEMENT'
  | 'PURCHASE_ORDER'
  | 'GOODS_RECEIVED'
  | 'PRESCRIPTION'
  | 'DELIVERY_NOTE'
  | 'PAYSLIP'
  | 'WEEKLY_SUMMARY'
  | 'MONTH_END_PACK'
  /** Any report from the Reports screen; entityId is the report key, params the filters. */
  | 'REPORT'
  /** A supply order with its quantities; prices and amounts only for the Admin and Operations Manager. */
  | 'SUPPLY_ORDER';
const MANAGERS: readonly string[] = [Role.ADMIN, Role.OPS_MANAGER];
/** Documents that never change once made, so a finished PDF is reused instead of rendered again. */
const IMMUTABLE: readonly DocumentKind[] = [
  'RECEIPT',
  'PAYMENT_RECEIPT',
  'GOODS_RECEIVED',
  'PRESCRIPTION',
  'DELIVERY_NOTE',
];
const DOWNLOAD_TTL_SECONDS = 300;

export interface DocumentRequest {
  kind: DocumentKind;
  entityId: string;
  from?: string | undefined;
  to?: string | undefined;
}

@Injectable()
export class PdfService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly data: DocumentDataService,
    @Inject(PDF_RENDERER) private readonly renderer: PdfRenderer,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
    @Inject(APP_ENV) private readonly env: Env,
    @InjectQueue(QueueName.PDF) private readonly queue: Queue,
    private readonly moduleRef: ModuleRef,
  ) {}

  // ------------------------------------------------------------------ access

  private assertLocation(user: AuthUser, locationId: string | null): void {
    const scope = locationScope(user);
    if (!scope) return; // ADMIN and OPS_MANAGER
    if (!locationId || !scope.includes(locationId)) {
      throw new AppError(ErrorCode.FORBIDDEN, 'You can only print documents for your own store.');
    }
  }

  /** Who may ask for which document (docs/03 §2: invoices and statements are Admin and Ops Manager only). */
  private async authorise(user: AuthUser, req: DocumentRequest): Promise<void> {
    switch (req.kind) {
      case 'RECEIPT': {
        const sale = await this.prisma.sale.findUnique({
          where: { id: req.entityId },
          select: { locationId: true, status: true },
        });
        if (!sale || sale.status !== 'COMPLETED')
          throw new AppError(ErrorCode.NOT_FOUND, 'Receipt not found.');
        this.assertLocation(user, sale.locationId);
        return;
      }
      case 'PAYMENT_RECEIPT': {
        const p = await this.prisma.customerPayment.findUnique({
          where: { id: req.entityId },
          select: { locationId: true },
        });
        if (!p) throw new AppError(ErrorCode.NOT_FOUND, 'Payment not found.');
        this.assertLocation(user, p.locationId);
        return;
      }
      case 'INVOICE': {
        if (!MANAGERS.includes(user.role))
          throw new AppError(
            ErrorCode.FORBIDDEN,
            'Invoices are for the Operations Manager and Admin.',
          );
        if (
          !(await this.prisma.invoice.findUnique({
            where: { id: req.entityId },
            select: { id: true },
          }))
        ) {
          throw new AppError(ErrorCode.NOT_FOUND, 'Invoice not found.');
        }
        return;
      }
      case 'GOODS_RECEIVED': {
        const grn = await this.prisma.goodsReceipt.findUnique({
          where: { id: req.entityId },
          select: { locationId: true, status: true },
        });
        if (!grn || grn.status !== 'POSTED')
          throw new AppError(ErrorCode.NOT_FOUND, 'Goods received note not found.');
        this.assertLocation(user, grn.locationId);
        return;
      }
      case 'DELIVERY_NOTE': {
        // For the buyer: no prices on it, so the supply officer may make it as well as the managers.
        if (!MANAGERS.includes(user.role) && user.role !== Role.SUPPLY_OFFICER)
          throw new AppError(
            ErrorCode.FORBIDDEN,
            'Delivery notes are for the supply officer, the Operations Manager and Admin.',
          );
        const o = await this.prisma.supplyOrder.findUnique({
          where: { id: req.entityId },
          select: { acceptance: { select: { id: true } } },
        });
        if (!o?.acceptance) throw new AppError(ErrorCode.NOT_FOUND, 'Delivery note not found.');
        return;
      }
      case 'SUPPLY_ORDER': {
        if (!MANAGERS.includes(user.role) && user.role !== Role.SUPPLY_OFFICER)
          throw new AppError(
            ErrorCode.FORBIDDEN,
            'Supply orders are for the supply officer, the Operations Manager and Admin.',
          );
        if (
          !(await this.prisma.supplyOrder.findUnique({
            where: { id: req.entityId },
            select: { id: true },
          }))
        )
          throw new AppError(ErrorCode.NOT_FOUND, 'Supply order not found.');
        return;
      }
      case 'PRESCRIPTION': {
        const rx = await this.prisma.prescription.findUnique({
          where: { id: req.entityId },
          select: { status: true, consultation: { select: { locationId: true } } },
        });
        if (!rx || rx.status !== 'ISSUED')
          throw new AppError(ErrorCode.NOT_FOUND, 'Prescription not found.');
        this.assertLocation(user, rx.consultation.locationId);
        return;
      }
      case 'PURCHASE_ORDER': {
        // The order carries the agreed prices, so only the people who may see vendor prices may make it.
        // D42: the Sales Manager too, for orders to their own stores.
        if (!isBuyer(user))
          throw new AppError(
            ErrorCode.FORBIDDEN,
            'Purchase orders are for the Admin, Operations and Sales Managers.',
          );
        const po = await this.prisma.purchaseOrder.findUnique({
          where: { id: req.entityId },
          select: { id: true, createdById: true, deliveryLocationId: true, deliverToPiggery: true },
        });
        if (!po || !inPoScope(user, po)) {
          throw new AppError(ErrorCode.NOT_FOUND, 'Purchase order not found.');
        }
        return;
      }
      case 'PAYSLIP': {
        // A payslip is one employee's pay: only the Admin and Operations Manager, and only once the run is approved.
        if (!MANAGERS.includes(user.role))
          throw new AppError(
            ErrorCode.FORBIDDEN,
            'Payslips are for the Operations Manager and Admin.',
          );
        const line = await this.prisma.payrollLine.findUnique({
          where: { id: req.entityId },
          select: { run: { select: { status: true } } },
        });
        if (!line) throw new AppError(ErrorCode.NOT_FOUND, 'Payslip not found.');
        if (!['APPROVED', 'PARTIALLY_PAID', 'PAID', 'LOCKED'].includes(line.run.status))
          throw new AppError(
            ErrorCode.INVALID_STATE,
            'Payslips can be made once the run is approved.',
          );
        return;
      }
      case 'WEEKLY_SUMMARY':
      case 'MONTH_END_PACK': {
        // Company finance, payroll and cost: the Admin only.
        if (user.role !== Role.ADMIN)
          throw new AppError(ErrorCode.FORBIDDEN, 'Summaries are for the Admin.');
        const found =
          req.kind === 'WEEKLY_SUMMARY'
            ? await this.prisma.weeklySummaryRun.findUnique({
                where: { id: req.entityId },
                select: { id: true },
              })
            : await this.prisma.monthEndPack.findUnique({
                where: { id: req.entityId },
                select: { id: true },
              });
        if (!found) throw new AppError(ErrorCode.NOT_FOUND, 'Summary not found.');
        return;
      }
      case 'STATEMENT': {
        if (!MANAGERS.includes(user.role))
          throw new AppError(
            ErrorCode.FORBIDDEN,
            'Statements are for the Operations Manager and Admin.',
          );
        if (
          !(await this.prisma.customer.findUnique({
            where: { id: req.entityId },
            select: { id: true },
          }))
        ) {
          throw new AppError(ErrorCode.NOT_FOUND, 'Customer not found.');
        }
        return;
      }
    }
  }

  // ------------------------------------------------------------------ requesting and reading

  /**
   * Asks for a PDF. Rendering happens in the worker, never inside this request. Returns at once with the document's
   * status; the client polls `get` until it is READY and then downloads from the signed link.
   */
  async request(user: AuthUser, req: DocumentRequest) {
    await this.authorise(user, req);
    const params = req.kind === 'STATEMENT' ? { from: req.from ?? null, to: req.to ?? null } : null;

    if (IMMUTABLE.includes(req.kind)) {
      const done = await this.prisma.generatedDocument.findFirst({
        where: { kind: req.kind, entityId: req.entityId, status: 'READY' },
        orderBy: { createdAt: 'desc' },
      });
      if (done) return this.view(done);
    }
    // The same person asking again while one is still being made gets that one.
    const inFlight = await this.prisma.generatedDocument.findFirst({
      where: {
        kind: req.kind,
        entityId: req.entityId,
        requestedById: user.id,
        status: { in: ['QUEUED', 'RENDERING'] },
        ...(params ? { params: { equals: params as Prisma.InputJsonValue } } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
    if (inFlight) return this.view(inFlight);

    const doc = await this.prisma.generatedDocument.create({
      data: {
        kind: req.kind,
        entityId: req.entityId,
        params: params ? (params as Prisma.InputJsonValue) : Prisma.JsonNull,
        requestedById: user.id,
      },
    });
    await this.queue.add('render', { documentId: doc.id }, { jobId: doc.id });
    return this.view(doc);
  }

  /**
   * Queues a report as a PDF. The caller (ReportsService) has already run the report for this person, so who may run it and
   * the filters are settled; the worker runs it again as the same person when it renders, so the PDF matches the screen.
   */
  async requestReport(user: AuthUser, key: string, query: ReportQuery) {
    const doc = await this.prisma.generatedDocument.create({
      data: {
        kind: 'REPORT',
        entityId: key,
        params: query as unknown as Prisma.InputJsonValue,
        requestedById: user.id,
      },
    });
    await this.queue.add('render', { documentId: doc.id }, { jobId: doc.id });
    return this.view(doc);
  }

  async get(user: AuthUser, id: string) {
    const doc = await this.prisma.generatedDocument.findUnique({ where: { id } });
    // 404, not 403: a document that is not yours is not acknowledged.
    if (!doc || (doc.requestedById !== user.id && !MANAGERS.includes(user.role))) {
      throw new AppError(ErrorCode.NOT_FOUND, 'Document not found.');
    }
    return this.view(doc);
  }

  /**
   * For an email attachment. The caller has already checked who may send this. Returns a finished file straight away when
   * there is one (receipts never change), otherwise a document record that the email worker renders just before sending,
   * so the web request that asked for the email never waits for Chromium.
   */
  async prepareForEmail(
    userId: string,
    req: DocumentRequest,
  ): Promise<{ fileId: string } | { documentId: string }> {
    if (IMMUTABLE.includes(req.kind)) {
      const done = await this.prisma.generatedDocument.findFirst({
        where: { kind: req.kind, entityId: req.entityId, status: 'READY', fileId: { not: null } },
        orderBy: { createdAt: 'desc' },
      });
      if (done?.fileId) return { fileId: done.fileId };
    }
    const params = req.kind === 'STATEMENT' ? { from: req.from ?? null, to: req.to ?? null } : null;
    const doc = await this.prisma.generatedDocument.create({
      data: {
        kind: req.kind,
        entityId: req.entityId,
        params: params ? (params as Prisma.InputJsonValue) : Prisma.JsonNull,
        requestedById: userId,
      },
    });
    return { documentId: doc.id };
  }

  private async view(doc: Prisma.GeneratedDocumentGetPayload<object>) {
    let url: string | null = null;
    if (doc.status === 'READY' && doc.fileId) {
      const file = await this.prisma.fileObject.findUnique({ where: { id: doc.fileId } });
      if (file)
        url = await this.storage.presignGet(
          file.key,
          DOWNLOAD_TTL_SECONDS,
          file.originalName ?? undefined,
        );
    }
    return {
      id: doc.id,
      kind: doc.kind,
      entityId: doc.entityId,
      status: doc.status,
      error:
        doc.status === 'FAILED'
          ? 'The document could not be made. Try again, or tell the Admin.'
          : null,
      url,
      expiresInSeconds: url ? DOWNLOAD_TTL_SECONDS : null,
    };
  }

  // ------------------------------------------------------------------ rendering (the worker calls this)

  /** Renders one queued document to PDF and stores it. Throws on failure so the queue retries with backoff. */
  async generate(documentId: string): Promise<void> {
    const doc = await this.prisma.generatedDocument.findUnique({ where: { id: documentId } });
    if (!doc || doc.status === 'READY') return; // a retry of a job that already finished
    const attempts = doc.attempts + 1;
    await this.prisma.generatedDocument.update({
      where: { id: doc.id },
      data: { status: 'RENDERING', attempts },
    });
    try {
      const built = await this.build(doc);
      const { html, layout, widthMm, name } = built;
      const protectWith = 'protectWith' in built ? built.protectWith : undefined;
      const landscape = 'landscape' in built ? built.landscape : false;
      let pdf = await this.renderer.render(html, { layout, widthMm, landscape });
      // A payslip is never stored or sent unprotected: if qpdf is missing or fails, the document fails and is retried.
      if (protectWith) pdf = await encryptPdf(pdf, protectWith, this.env.QPDF_PATH);
      const key = `documents/${doc.kind.toLowerCase()}/${doc.entityId}/${doc.id}.pdf`;
      await this.storage.put(key, pdf, 'application/pdf');
      await this.prisma.$transaction(async (tx) => {
        const file = await tx.fileObject.create({
          data: {
            key,
            bucket: this.env.S3_BUCKET,
            mimeType: 'application/pdf',
            sizeBytes: pdf.length,
            originalName: name,
            uploadedById: doc.requestedById,
            entityType: doc.kind,
            entityId: doc.entityId,
            purpose: 'document-pdf',
          },
        });
        if (doc.kind === 'RECEIPT') {
          await tx.sale.update({
            where: { id: doc.entityId },
            data: { receiptPdfFileId: file.id },
          });
        }
        if (doc.kind === 'GOODS_RECEIVED') {
          await tx.goodsReceipt.update({
            where: { id: doc.entityId },
            data: { pdfFileId: file.id },
          });
        }
        if (doc.kind === 'PRESCRIPTION') {
          await tx.prescription.update({
            where: { id: doc.entityId },
            data: { pdfFileId: file.id },
          });
        }
        if (doc.kind === 'PAYSLIP') {
          await tx.payslip.upsert({
            where: { payrollLineId: doc.entityId },
            create: { payrollLineId: doc.entityId, pdfFileId: file.id },
            update: { pdfFileId: file.id, generatedAt: new Date() },
          });
        }
        if (doc.kind === 'PURCHASE_ORDER') {
          await tx.purchaseOrder.update({
            where: { id: doc.entityId },
            data: { pdfFileId: file.id },
          });
        }
        await tx.generatedDocument.update({
          where: { id: doc.id },
          data: { status: 'READY', fileId: file.id, error: null, completedAt: new Date() },
        });
        await this.audit.record(
          {
            action: 'DOCUMENT_GENERATED',
            entityType: doc.kind,
            entityId: doc.entityId,
            after: { documentId: doc.id, fileId: file.id, bytes: pdf.length },
            actorId: doc.requestedById,
          },
          tx,
        );
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      await this.prisma.generatedDocument.update({
        where: { id: doc.id },
        data: {
          status: attempts >= MAX_ATTEMPTS ? 'FAILED' : 'QUEUED',
          error: message.slice(0, 500),
        },
      });
      throw e;
    }
  }

  private async build(doc: Prisma.GeneratedDocumentGetPayload<object>) {
    switch (doc.kind as DocumentKind) {
      case 'RECEIPT': {
        const data = await this.data.receipt(doc.entityId, { width: '80' });
        return {
          html: renderTemplate('RECEIPT', data),
          layout: 'ROLL' as const,
          widthMm: 80,
          name: `Receipt ${data.number}.pdf`,
        };
      }
      case 'PAYMENT_RECEIPT': {
        const data = await this.data.paymentReceipt(doc.entityId);
        return {
          html: renderTemplate('PAYMENT_RECEIPT', data),
          layout: 'A4' as const,
          widthMm: undefined,
          name: `Payment ${data.number}.pdf`,
        };
      }
      case 'INVOICE': {
        const data = await this.data.invoice(doc.entityId);
        return {
          html: renderTemplate('INVOICE', data),
          layout: 'A4' as const,
          widthMm: undefined,
          name: `Invoice ${data.number}.pdf`,
        };
      }
      case 'STATEMENT': {
        const p = (doc.params ?? {}) as { from?: string | null; to?: string | null };
        const data = await this.data.statement(
          doc.entityId,
          p.from ?? undefined,
          p.to ?? undefined,
        );
        return {
          html: renderTemplate('STATEMENT', data),
          layout: 'A4' as const,
          widthMm: undefined,
          name: `Statement ${data.customer.name}.pdf`,
        };
      }
      case 'GOODS_RECEIVED': {
        const data = await this.data.goodsReceived(doc.entityId);
        return {
          html: renderTemplate('GOODS_RECEIVED', data),
          layout: 'A4' as const,
          widthMm: undefined,
          name: `Goods received ${data.number}.pdf`,
        };
      }
      case 'DELIVERY_NOTE': {
        const data = await this.data.deliveryNote(doc.entityId);
        return {
          html: renderTemplate('DELIVERY_NOTE', data),
          layout: 'A4' as const,
          widthMm: undefined,
          name: `Delivery note ${data.number}.pdf`,
        };
      }
      case 'PRESCRIPTION': {
        const data = await this.data.prescription(doc.entityId);
        return {
          html: renderTemplate('PRESCRIPTION', data),
          layout: 'A4' as const,
          widthMm: undefined,
          name: `Prescription ${data.number}.pdf`,
        };
      }
      case 'WEEKLY_SUMMARY':
      case 'MONTH_END_PACK': {
        const p = await this.data.summaryPack(
          doc.kind as 'WEEKLY_SUMMARY' | 'MONTH_END_PACK',
          doc.entityId,
        );
        return {
          html: renderTemplate('SUMMARY_PACK', p.html),
          layout: 'A4' as const,
          widthMm: undefined,
          name: p.name,
        };
      }
      case 'PAYSLIP': {
        const p = await this.data.payslip(doc.entityId);
        return {
          html: renderTemplate('PAYSLIP', p.html),
          layout: 'A4' as const,
          widthMm: undefined,
          name: p.name,
          protectWith: p.password,
        };
      }
      case 'PURCHASE_ORDER': {
        const data = await this.data.purchaseOrder(doc.entityId);
        return {
          html: renderTemplate('PURCHASE_ORDER', data),
          layout: 'A4' as const,
          widthMm: undefined,
          name: `Purchase order ${data.number.replace('/', ' ')}.pdf`,
        };
      }
      case 'SUPPLY_ORDER': {
        // Prices and amounts only for the people who may see supply money (docs/11 D13), decided by who asked.
        const by = await this.prisma.user.findUnique({
          where: { id: doc.requestedById },
          select: { role: true },
        });
        const data = await this.data.supplyOrder(doc.entityId, MANAGERS.includes(by?.role ?? ''));
        return {
          html: renderTemplate('SUPPLY_ORDER', data),
          layout: 'A4' as const,
          widthMm: undefined,
          name: `Supply order ${data.number}.pdf`,
        };
      }
      case 'REPORT': {
        // Run as the person who asked: their role and stores decide what the report holds.
        const user = await loadAuthUser(this.prisma, doc.requestedById, 'pdf-worker');
        if (!user) throw new Error('The person who asked for this report no longer has access.');
        // Looked up when needed: the worker registers ReportsService itself, the API has it from ReportsModule.
        const reports = this.moduleRef.get(ReportsService, { strict: false });
        const query = (doc.params ?? {}) as ReportQuery;
        const result = await reports.run(user, doc.entityId, query);
        const filters = query.locationId
          ? [
              {
                label: 'Place',
                value:
                  (
                    await this.prisma.location.findUnique({
                      where: { id: query.locationId },
                      select: { name: true },
                    })
                  )?.name ?? '',
              },
            ]
          : [];
        const data = reportDocument(result, { preparedBy: user.name, at: new Date(), filters });
        return {
          html: renderTemplate('REPORT', { ...data, company: await this.data.company() }),
          layout: 'A4' as const,
          widthMm: undefined,
          landscape: data.landscape,
          name: `${result.title}${data.period ? ` ${data.period}` : ''}.pdf`.replace(
            /[\\/:*?"<>|]/g,
            '-',
          ),
        };
      }
      default:
        throw new Error(`Unknown document kind ${doc.kind}`);
    }
  }

  // ------------------------------------------------------------------ receipts on paper (docs/modules/sales-pos §5)

  /**
   * The receipt for the till printer, available the moment the sale completes. The first print is free; any later copy
   * is a reprint that needs a reason and is logged, so a receipt cannot be run off again quietly.
   */
  async printReceipt(user: AuthUser, saleId: string, width: '58' | '80'): Promise<string> {
    const sale = await this.prisma.sale.findUnique({
      where: { id: saleId },
      select: { locationId: true, status: true },
    });
    if (!sale || sale.status !== 'COMPLETED')
      throw new AppError(ErrorCode.NOT_FOUND, 'Receipt not found.');
    this.assertLocation(user, sale.locationId);
    // Claim the first print atomically: two tablets pressing Print at once cannot both get the free copy.
    const claimed = await this.prisma.sale.updateMany({
      where: { id: saleId, receiptPrintedAt: null },
      data: { receiptPrintedAt: new Date() },
    });
    if (claimed.count === 0) {
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'This receipt has already been printed. Use Reprint and give a reason.',
        { reprintRequired: true },
      );
    }
    return renderTemplate('RECEIPT', await this.data.receipt(saleId, { width }));
  }

  async reprintReceipt(
    user: AuthUser,
    saleId: string,
    reason: string,
    width: '58' | '80',
  ): Promise<string> {
    const sale = await this.prisma.sale.findUnique({
      where: { id: saleId },
      select: { locationId: true, status: true },
    });
    if (!sale || sale.status !== 'COMPLETED')
      throw new AppError(ErrorCode.NOT_FOUND, 'Receipt not found.');
    this.assertLocation(user, sale.locationId);
    const number = await this.prisma.$transaction(async (tx) => {
      await tx.receiptReprint.create({ data: { saleId, byId: user.id, reason } });
      await tx.sale.updateMany({
        where: { id: saleId, receiptPrintedAt: null },
        data: { receiptPrintedAt: new Date() },
      });
      const count = await tx.receiptReprint.count({ where: { saleId } });
      await this.audit.record(
        {
          action: 'RECEIPT_REPRINTED',
          entityType: 'Sale',
          entityId: saleId,
          after: { reprint: count },
          reason,
        },
        tx,
      );
      return count;
    });
    return renderTemplate(
      'RECEIPT',
      await this.data.receipt(saleId, { width, reprintNumber: number }),
    );
  }
}
