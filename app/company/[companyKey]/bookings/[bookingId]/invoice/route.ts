import { MemberAccessError } from "@/lib/companies/members";
import { getOrIssueInvoice, InvoiceError } from "@/lib/invoices/service";
import { renderInvoicePdf } from "@/lib/invoices/pdf";

export const runtime = "nodejs";

export async function POST(request: Request, context: { params: Promise<{ companyKey: string; bookingId: string }> }) {
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  // Issuance is a mutation: never expose it through GET or accept cross-origin requests.
  // Follow the deployment proxy's public host, as Next Server Actions do. The
  // internal request URL can be HTTP/localhost even for a public HTTPS request.
  const publicHost = request.headers.get("x-forwarded-host")?.split(",")[0].trim() ?? request.headers.get("host") ?? new URL(request.url).host;
  let sameOrigin = false;
  try { const origin = new URL(request.headers.get("origin") ?? ""); sameOrigin = ["http:", "https:"].includes(origin.protocol) && origin.host === publicHost; } catch { /* Missing/malformed origin is rejected. */ }
  if (!sameOrigin)
    return Response.json({ message: "Ungültiger Download-Aufruf. Bitte die Buchungsübersicht verwenden." }, { status: 403, headers });
  try {
    const { companyKey, bookingId } = await context.params;
    const invoice = await getOrIssueInvoice(companyKey, bookingId);
    const pdf = await renderInvoicePdf(invoice);
    return new Response(new Uint8Array(pdf), { headers: { ...headers, "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="Rechnung-${invoice.invoiceNumber}.pdf"` } });
  } catch (error) {
    const status = error instanceof MemberAccessError ? error.reason === "UNAUTHENTICATED" ? 401 : 403 : error instanceof InvoiceError ? 422 : 500;
    return Response.json({ message: error instanceof InvoiceError || error instanceof MemberAccessError ? error.message : "Die Rechnung konnte gerade nicht heruntergeladen werden. Bitte erneut versuchen." }, { status, headers });
  }
}
