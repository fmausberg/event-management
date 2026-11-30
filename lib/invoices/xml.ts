import "server-only";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Invoice, InvoiceXml } from "@prisma/client";
import { isCountryCode } from "@/lib/taxes/countries";

export const XML_PROFILE = "MINIMUM";
export const XML_FORMAT = "ZUGFeRD 2.5.2 / Factur-X 1.09.2";
export type InvoiceDocument = Invoice & { xml?: InvoiceXml | null };
export const xmlEscape = (value: string) => value.replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
export const xmlDigest = (xml: string) => createHash("sha256").update(xml, "utf8").digest("hex");
export function hasZugferdSellerId(value: string | null) {
  const vat = value?.trim();
  return !!vat && /^[A-Z]{2}\S[\s\S]*$/.test(vat) && (isCountryCode(vat.slice(0, 2)) || ["EL", "XI"].includes(vat.slice(0, 2)));
}

// Exact integer-cent formatting, independent of locale and floating point division.
const amount = (minor: number) => {
  if (!Number.isSafeInteger(minor) || minor < 0) throw new Error("Invalid invoice amount");
  return `${Math.trunc(minor / 100)}.${String(minor % 100).padStart(2, "0")}`;
};

export function generateInvoiceXml(invoice: Invoice) {
  if (!hasZugferdSellerId(invoice.issuerVatId)) throw new Error("MINIMUM requires a seller VAT identifier with a valid country prefix (BR-CO-26)");
  const date = new Intl.DateTimeFormat("en-GB", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Europe/Berlin" }).formatToParts(invoice.issuedAt);
  const issued = ["year", "month", "day"].map(type => date.find(part => part.type === type)!.value).join("");
  const registration = (value: string | null, scheme: string) => value?.trim() ? `<ram:SpecifiedTaxRegistration><ram:ID schemeID="${scheme}">${xmlEscape(value.trim())}</ram:ID></ram:SpecifiedTaxRegistration>` : "";
  // MINIMUM explicitly permits a BuyerTradeParty without PostalTradeAddress.
  // It is a booking aid: full line/service/tax information remains in the PDF.
  const content = `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">
  <rsm:ExchangedDocumentContext><ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>urn:factur-x.eu:1p0:minimum</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext>
  <rsm:ExchangedDocument><ram:ID>${xmlEscape(invoice.invoiceNumber)}</ram:ID><ram:TypeCode>380</ram:TypeCode><ram:IssueDateTime><udt:DateTimeString format="102">${issued}</udt:DateTimeString></ram:IssueDateTime></rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>
    <ram:ApplicableHeaderTradeAgreement>
      <ram:SellerTradeParty><ram:Name>${xmlEscape(invoice.issuerName)}</ram:Name><ram:PostalTradeAddress><ram:CountryID>${xmlEscape(invoice.issuerCountryCode)}</ram:CountryID></ram:PostalTradeAddress>${registration(invoice.issuerVatId, "VA")}${registration(invoice.issuerTaxNumber, "FC")}</ram:SellerTradeParty>
      <ram:BuyerTradeParty><ram:Name>${xmlEscape(invoice.customerName?.trim() || "Privatkunde")}</ram:Name></ram:BuyerTradeParty>
    </ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeDelivery/>
    <ram:ApplicableHeaderTradeSettlement><ram:InvoiceCurrencyCode>${xmlEscape(invoice.currency)}</ram:InvoiceCurrencyCode><ram:SpecifiedTradeSettlementHeaderMonetarySummation>
      <ram:TaxBasisTotalAmount>${amount(invoice.netMinor)}</ram:TaxBasisTotalAmount><ram:TaxTotalAmount currencyID="${xmlEscape(invoice.currency)}">${amount(invoice.taxMinor)}</ram:TaxTotalAmount><ram:GrandTotalAmount>${amount(invoice.grossMinor)}</ram:GrandTotalAmount><ram:DuePayableAmount>0.00</ram:DuePayableAmount>
    </ram:SpecifiedTradeSettlementHeaderMonetarySummation></ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>
`;
  return { content, sha256: xmlDigest(content), profile: XML_PROFILE, formatVersion: XML_FORMAT };
}

let validator: Promise<{ validate: (xml: string) => void }> | undefined;
async function loadValidator() {
  const { XmlDocument, XsdValidator, XmlBufferInputProvider, xmlRegisterInputProvider, ParseOption } = await import("libxml2-wasm");
  const names = ["Factur-X_MINIMUM.xsd", ...["QualifiedDataType", "ReusableAggregateBusinessInformationEntity", "UnqualifiedDataType"].map(type => `Factur-X_1.09_MINIMUM_urn_un_unece_uncefact_data_standard_${type}_100.xsd`)];
  const schemas = await Promise.all(names.map(async name => [name, await readFile(path.join(process.cwd(), "public/invoice-assets", name))] as const));
  xmlRegisterInputProvider(new XmlBufferInputProvider(Object.fromEntries(schemas)));
  const schemaDoc = XmlDocument.fromBuffer(schemas[0][1], { url: names[0] });
  let xsd;
  try { xsd = XsdValidator.fromDoc(schemaDoc); } finally { schemaDoc.dispose(); }
  return { validate(xml: string) {
    const doc = XmlDocument.fromString(xml, { option: ParseOption.XML_PARSE_NO_XXE });
    try { xsd.validate(doc); } finally { doc.dispose(); }
  } };
}

export async function validateInvoiceXml(content: string) {
  const schema = await (validator ??= loadValidator().catch(error => { validator = undefined; throw error; }));
  schema.validate(content);
}
