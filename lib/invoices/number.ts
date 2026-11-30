export function invoiceYear(issuedAt: Date): number {
  return Number(new Intl.DateTimeFormat("en", { year: "numeric", timeZone: "Europe/Berlin" }).format(issuedAt));
}

// Each company has a separate sequence per Berlin calendar year.
export function formatInvoiceNumber(issuedAt: Date, sequence: number) {
  const year = invoiceYear(issuedAt);
  return `RE-EP-${year}-${String(sequence).padStart(6, "0")}`;
}
