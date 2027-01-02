import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, Role } from '@gdas/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import ExcelJS from 'exceljs';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import type { AuthUser } from '../common/request-context';
import { CatalogueService } from '../catalogue/catalogue.service';
import { FILE_STORAGE, type FileStorage } from '../files/file-storage';
import { FilesService } from '../files/files.service';
import { Prisma } from '../generated/prisma/client';
import { InventoryService } from '../inventory/inventory.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import {
  IMPORT_TYPES,
  type ImportType,
  type ParsedRow,
  type PlanOutcome,
  type RowIssue,
} from './import-types';
import { cellText } from './parsers';

/** Larger files should go through the worker queue; until then the limit keeps a request fast and a transaction short. */
const MAX_ROWS = 5000;
const MAX_REPORTED_ISSUES = 500;
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

@Injectable()
export class ImportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
    private readonly catalogue: CatalogueService,
    private readonly inventory: InventoryService,
    private readonly settings: SettingsService,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
  ) {}

  types(user: AuthUser) {
    return {
      items: Object.values(IMPORT_TYPES)
        .filter((t) => t.roles.includes(user.role))
        .map((t) => ({ key: t.key, label: t.label, columns: t.columns })),
    };
  }

  private type(user: AuthUser, key: string): ImportType<never> {
    const t = IMPORT_TYPES[key];
    if (!t) throw new AppError(ErrorCode.NOT_FOUND, `There is no import called "${key}".`);
    if (!t.roles.includes(user.role))
      throw new AppError(ErrorCode.FORBIDDEN, 'You do not have permission to run this import.');
    return t;
  }

  // ------------------------------------------------------------------ templates

  async template(user: AuthUser, key: string): Promise<Buffer> {
    const t = this.type(user, key);
    const wb = new ExcelJS.Workbook();
    // Excel allows 31 characters and no : \ / ? * [ ] in a sheet name; labels are written for people, so tidy them here.
    const ws = wb.addWorksheet(
      t.label
        .replace(/[:\\?*/[\]]/g, '')
        .slice(0, 31)
        .trim(),
    );
    ws.columns = t.columns.map((c) => ({
      header: c.name,
      key: c.name,
      width: Math.max(14, c.name.length + 4),
    }));
    ws.getRow(1).font = { bold: true };
    ws.getRow(1).eachCell((cell, i) => {
      if (t.columns[i - 1]?.required)
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2CC' } };
    });
    // An example row the importer ignores: its first cell holds the word EXAMPLE, so the data starts one cell to the right of nothing.
    ws.addRow(
      Object.fromEntries(
        t.columns.map((c, i) => [c.name, i === 0 ? `EXAMPLE ${c.example}`.trim() : c.example]),
      ),
    );
    ws.getRow(2).font = { italic: true, color: { argb: 'FF808080' } };
    ws.views = [{ state: 'frozen', ySplit: 1 }];

    const notes = wb.addWorksheet('Notes');
    notes.columns = [
      { header: 'Column', key: 'c', width: 22 },
      { header: 'Required', key: 'r', width: 10 },
      { header: 'What to enter', key: 'n', width: 80 },
    ];
    notes.getRow(1).font = { bold: true };
    for (const c of t.columns) notes.addRow({ c: c.name, r: c.required ? 'yes' : 'no', n: c.note });
    notes.addRow({});
    notes.addRow({
      c: 'Rules',
      n: 'Row 2 (starting with EXAMPLE) is ignored. Money and quantities are numbers only. Dates: YYYY-MM-DD or DD/MM/YYYY.',
    });
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  // ------------------------------------------------------------------ parsing

  /** Reads CSV or XLSX into rows keyed by lower-case header. Rows whose first cell starts with EXAMPLE are skipped. */
  async parseFile(
    buffer: Buffer,
    mimeType: string,
  ): Promise<{ headers: string[]; rows: ParsedRow[] }> {
    let matrix: unknown[][];
    if (mimeType === XLSX) {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buffer as never);
      const ws = wb.worksheets.find((w) => w.name.toLowerCase() !== 'notes') ?? wb.worksheets[0];
      if (!ws) throw new AppError(ErrorCode.VALIDATION_FAILED, 'The workbook has no sheets.');
      matrix = [];
      ws.eachRow({ includeEmpty: true }, (row) => {
        const cells: unknown[] = [];
        row.eachCell({ includeEmpty: true }, (cell, col) => {
          const v = cell.value;
          // Formatted words, links and formulas arrive as objects; every import reads plain values (a SKU is also looked up).
          cells[col - 1] =
            v !== null && typeof v === 'object' && !(v instanceof Date) ? cellText(v) : v;
        });
        matrix[row.number - 1] = cells;
      });
    } else {
      matrix = parseCsv(buffer.toString('utf8'), {
        relax_column_count: true,
        skip_empty_lines: false,
        bom: true,
      }) as unknown[][];
    }
    const headerRow = (matrix[0] ?? []).map((h) =>
      String((h as { text?: string } | null)?.text ?? h ?? '').trim(),
    );
    const headers = headerRow.map((h) => h.toLowerCase());
    const rows: ParsedRow[] = [];
    for (let i = 1; i < matrix.length; i++) {
      const cells = matrix[i];
      if (!cells || cells.every((c) => c === undefined || c === null || String(c).trim() === ''))
        continue;
      if (
        String(cells[0] ?? '')
          .trim()
          .toUpperCase()
          .startsWith('EXAMPLE')
      )
        continue;
      rows.push({
        rowNumber: i + 1,
        cells: Object.fromEntries(headers.map((h, idx) => [h, cells[idx]]).filter(([h]) => h)),
      });
    }
    return { headers, rows };
  }

  private async loadAndPlan(
    user: AuthUser,
    t: ImportType<never>,
    fileId: string,
    db: Prisma.TransactionClient | PrismaService,
  ): Promise<{ outcome: PlanOutcome<never> | null; issues: RowIssue[]; totalRows: number }> {
    const file = await this.files.get(user, fileId);
    if (file.purpose !== 'import-file')
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'That file was not uploaded as an import file.',
      );
    const { headers, rows } = await this.parseFile(await this.storage.get(file.key), file.mimeType);

    const missing = t.columns
      .filter((c) => c.required && !headers.includes(c.name.toLowerCase()))
      .map((c) => c.name);
    if (missing.length)
      return {
        outcome: null,
        issues: [
          {
            row: 1,
            column: missing[0]!,
            message: `The file is missing these required columns: ${missing.join(', ')}. Download the template to see the right headings.`,
          },
        ],
        totalRows: rows.length,
      };
    if (rows.length === 0)
      return {
        outcome: null,
        issues: [{ row: 2, column: '', message: 'The file has no data rows.' }],
        totalRows: 0,
      };
    if (rows.length > MAX_ROWS)
      return {
        outcome: null,
        issues: [
          {
            row: 1,
            column: '',
            message: `This file has ${rows.length} rows. Import at most ${MAX_ROWS} at a time.`,
          },
        ],
        totalRows: rows.length,
      };

    const outcome = await t.plan(rows, db, { catalogue: this.catalogue });
    return { outcome, issues: outcome.issues, totalRows: rows.length };
  }

  // ------------------------------------------------------------------ jobs

  /** Upload step: records the job, validates at once, and returns the preview (counts and row-level errors). */
  async create(user: AuthUser, typeKey: string, fileId: string) {
    const t = this.type(user, typeKey);
    const job = await this.prisma.importJob.create({
      data: { type: typeKey, fileId, status: 'VALIDATING', createdById: user.id },
    });
    try {
      const { outcome, issues, totalRows } = await this.loadAndPlan(user, t, fileId, this.prisma);
      const errors = issues.slice(0, MAX_REPORTED_ISSUES);
      const valid = issues.length === 0 && outcome !== null;
      await this.prisma.importJob.update({
        where: { id: job.id },
        data: {
          status: valid ? 'VALID' : 'INVALID',
          summary: {
            totalRows,
            ...(outcome?.counts ?? { create: 0, update: 0, skip: 0 }),
            errorCount: issues.length,
            warnings: (outcome?.warnings ?? []).slice(0, 100),
          } as unknown as Prisma.InputJsonValue,
          errors: errors as unknown as Prisma.InputJsonValue,
        },
      });
    } catch (e) {
      await this.prisma.importJob.update({
        where: { id: job.id },
        data: {
          status: 'FAILED',
          errors: [
            {
              row: 0,
              column: '',
              message:
                e instanceof AppError
                  ? e.message
                  : 'The file could not be read. Check that it is a valid .xlsx or .csv file.',
            },
          ] as never,
        },
      });
    }
    await this.audit.record({
      action: 'IMPORT_VALIDATED',
      entityType: 'ImportJob',
      entityId: job.id,
      after: { type: typeKey, fileId },
    });
    return this.get(user, job.id);
  }

  async get(user: AuthUser, id: string) {
    const job = await this.prisma.importJob.findUnique({ where: { id } });
    if (!job || (job.createdById !== user.id && user.role !== Role.ADMIN))
      throw new AppError(ErrorCode.NOT_FOUND, 'Import not found.');
    return job;
  }

  async list(user: AuthUser, q: { page: number; pageSize: number }) {
    const where = user.role === Role.ADMIN ? {} : { createdById: user.id };
    const [total, items] = await Promise.all([
      this.prisma.importJob.count({ where }),
      this.prisma.importJob.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return { items, page: q.page, pageSize: q.pageSize, total };
  }

  /** Commit: all or nothing, in one transaction, re-checked against today's data so a stale preview cannot sneak through. */
  async commit(user: AuthUser, id: string) {
    const job = await this.get(user, id);
    const t = this.type(user, job.type);
    if (job.status !== 'VALID')
      throw new AppError(
        ErrorCode.INVALID_STATE,
        job.status === 'COMMITTED'
          ? 'This import was already committed.'
          : 'Only a valid import can be committed. Fix the errors and upload again.',
      );
    const claimed = await this.prisma.importJob.updateMany({
      where: { id, status: 'VALID' },
      data: { status: 'COMMITTING' },
    });
    if (claimed.count === 0)
      throw new AppError(ErrorCode.INVALID_STATE, 'This import is already being committed.');

    const goLive = await this.settings.get<string | null>('system.goLiveDate').catch(() => null);
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const { outcome, issues } = await this.loadAndPlan(user, t, job.fileId, tx);
          if (!outcome || issues.length > 0) {
            throw new AppError(
              ErrorCode.INVALID_STATE,
              'The data changed since the preview and the file no longer validates. Upload it again.',
              { issues: issues.slice(0, 20) },
            );
          }
          await t.apply(tx, outcome.plan, {
            userId: user.id,
            catalogue: this.catalogue,
            inventory: this.inventory,
            goLiveDate: goLive,
          });
          await this.audit.record(
            {
              action: 'IMPORT_COMMITTED',
              entityType: 'ImportJob',
              entityId: id,
              after: { type: job.type, fileId: job.fileId, ...outcome.counts },
            },
            tx,
          );
        },
        { timeout: 120_000, maxWait: 10_000 },
      );
      await this.prisma.importJob.update({
        where: { id },
        data: { status: 'COMMITTED', committedAt: new Date() },
      });
    } catch (e) {
      const message =
        e instanceof AppError ? e.message : 'The import failed and nothing was saved.';
      await this.prisma.importJob.update({
        where: { id },
        data: { status: 'FAILED', errors: [{ row: 0, column: '', message }] as never },
      });
      await this.audit.record({
        action: 'IMPORT_FAILED',
        entityType: 'ImportJob',
        entityId: id,
        after: { message },
      });
      throw e instanceof AppError ? e : new AppError(ErrorCode.INTERNAL, message);
    }
    return this.get(user, id);
  }
}
