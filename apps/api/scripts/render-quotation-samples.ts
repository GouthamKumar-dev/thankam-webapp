import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import { QuotationsService } from '../src/modules/quotations/quotations.service';
import { QuotationPdfService } from '../src/modules/quotations/quotation-pdf.service';
import { combinedQuotationFixture, sampleCompany } from '../src/modules/quotations/quotation-renderer.fixture';

async function main() {
  const output = process.argv[2];
  if (!output) throw new Error('Provide an output directory');
  fs.mkdirSync(output, { recursive: true });
  const quotation = combinedQuotationFixture();
  const service = Object.create(QuotationsService.prototype) as QuotationsService;
  const quoteHtml = service.renderPrintableHtml(quotation as any, sampleCompany as any).html;
  const agreementHtml = service.renderAgreementHtml(quotation as any, sampleCompany as any).html;
  const pdf = new QuotationPdfService();
  const quotePdf = await pdf.generateQuotationPdf(quotation, sampleCompany);
  const agreementPdf = await pdf.generateAgreementPdf(quotation, sampleCompany);
  fs.writeFileSync(path.join(output, 'thankam-sample-combined-quotation.html'), quoteHtml, 'utf8');
  fs.writeFileSync(path.join(output, 'thankam-sample-combined-agreement.html'), agreementHtml, 'utf8');
  fs.writeFileSync(path.join(output, 'thankam-sample-combined-quotation.pdf'), quotePdf);
  fs.writeFileSync(path.join(output, 'thankam-sample-combined-agreement.pdf'), agreementPdf);
  for (const name of ['thankam-sample-combined-quotation.html','thankam-sample-combined-agreement.html','thankam-sample-combined-quotation.pdf','thankam-sample-combined-agreement.pdf']) console.log(path.resolve(output, name));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
