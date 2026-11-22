import { Global, Module } from '@nestjs/common';
import { DocumentDataService } from './document-data.service';
import { DocumentsController } from './documents.controller';
import { PDF_RENDERER, PlaywrightPdfRenderer } from './pdf-renderer';
import { PdfService } from './pdf.service';

/** The API asks for documents; the worker renders them (it adds `PdfProcessor`). Both share this module. */
@Global()
@Module({
  controllers: [DocumentsController],
  providers: [
    DocumentDataService,
    PdfService,
    { provide: PDF_RENDERER, useClass: PlaywrightPdfRenderer },
  ],
  exports: [PdfService, DocumentDataService, PDF_RENDERER],
})
export class PdfModule {}
