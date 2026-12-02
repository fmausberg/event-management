import "server-only";
import { renderInvoiceLayout } from "./pdf-layout";
import { embedInvoiceXml } from "./pdfa";
import type { InvoiceDocument } from "./xml";

// The layout may evolve; the persisted XML and all financial snapshot data stay fixed.
export async function renderInvoicePdf(invoice: InvoiceDocument): Promise<Uint8Array> {
  const layout = await renderInvoiceLayout(invoice);
  // Historical invoices missing a suitable seller identifier remain ordinary PDFs.
  return invoice.xml ? embedInvoiceXml(layout, invoice) : layout;
}
