import "server-only";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument, PDFName, PDFString, PDFHexString, AFRelationship } from "pdf-lib";
import { xmlEscape, xmlDigest, XML_PROFILE, XML_FORMAT, type InvoiceDocument } from "./xml";

let iccBytes: Promise<Buffer> | undefined;

/** PDF/A-3b container with the original Factur-X MINIMUM attachment. */
export async function embedInvoiceXml(layout: Uint8Array, invoice: InvoiceDocument) {
  const xml = invoice.xml;
  if (!xml || xml.profile !== XML_PROFILE || xml.formatVersion !== XML_FORMAT || xmlDigest(xml.content) !== xml.sha256)
    throw new Error("Missing, unsupported or damaged immutable invoice XML");
  const pdf = await PDFDocument.load(layout, { updateMetadata: false });
  const producer = "event-management", title = `Rechnung ${invoice.invoiceNumber}`;
  pdf.setTitle(title); pdf.setCreator(producer); pdf.setProducer(producer);
  pdf.setCreationDate(invoice.issuedAt); pdf.setModificationDate(invoice.issuedAt);
  pdf.catalog.set(PDFName.of("Lang"), PDFString.of("de-DE"));
  const context = pdf.context;
  const icc = context.register(context.stream(await (iccBytes ??= readFile(path.join(process.cwd(), "public/invoice-assets/sRGB.icc"))), { N: 3 }));
  const outputIntent = context.register(context.obj({ Type: "OutputIntent", S: "GTS_PDFA1", OutputConditionIdentifier: PDFString.of("sRGB IEC61966-2.1"), Info: PDFString.of("sRGB IEC61966-2.1"), DestOutputProfile: icc }));
  pdf.catalog.set(PDFName.of("OutputIntents"), context.obj([outputIntent]));
  const properties = [
    ["DocumentFileName", "factur-x.xml", "Name of the embedded XML invoice file"],
    ["DocumentType", "INVOICE", "Invoice document type"],
    ["Version", "1.0", "Factur-X metadata version"],
    ["ConformanceLevel", "MINIMUM", "Factur-X conformance level"],
  ];
  const namespace = "urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#";
  const date = invoice.issuedAt.toISOString();
  const metadata = `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/" pdfaid:part="3" pdfaid:conformance="B"/>
<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:format>application/pdf</dc:format><dc:title><rdf:Alt><rdf:li xml:lang="x-default">${xmlEscape(title)}</rdf:li></rdf:Alt></dc:title></rdf:Description>
<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:CreatorTool="${producer}" xmp:CreateDate="${date}" xmp:ModifyDate="${date}" xmp:MetadataDate="${date}"/>
<rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/" pdf:Producer="${producer}"/>
<rdf:Description rdf:about="" xmlns:fx="${namespace}">${properties.map(([name, value]) => `<fx:${name}>${value}</fx:${name}>`).join("")}</rdf:Description>
<rdf:Description rdf:about="" xmlns:pdfaExtension="http://www.aiim.org/pdfa/ns/extension/" xmlns:pdfaSchema="http://www.aiim.org/pdfa/ns/schema#" xmlns:pdfaProperty="http://www.aiim.org/pdfa/ns/property#">
<pdfaExtension:schemas><rdf:Bag><rdf:li rdf:parseType="Resource"><pdfaSchema:schema>Factur-X PDF/A Extension Schema</pdfaSchema:schema><pdfaSchema:namespaceURI>${namespace}</pdfaSchema:namespaceURI><pdfaSchema:prefix>fx</pdfaSchema:prefix><pdfaSchema:property><rdf:Seq>${properties.map(([name, , description]) => `<rdf:li rdf:parseType="Resource"><pdfaProperty:name>${name}</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>${description}</pdfaProperty:description></rdf:li>`).join("")}</rdf:Seq></pdfaSchema:property></rdf:li></rdf:Bag></pdfaExtension:schemas>
</rdf:Description></rdf:RDF></x:xmpmeta>
<?xpacket end="w"?>`;
  const metadataRef = context.register(context.stream(Buffer.from(metadata, "utf8"), { Type: "Metadata", Subtype: "XML" }));
  pdf.catalog.set(PDFName.of("Metadata"), metadataRef);
  context.trailerInfo.ID = context.obj([PDFHexString.of(xml.sha256.slice(0, 32)), PDFHexString.of(createHash("sha256").update(layout).digest("hex").slice(0, 32))]);
  await pdf.attach(Buffer.from(xml.content, "utf8"), "factur-x.xml", { mimeType: "text/xml", description: "Factur-X MINIMUM invoice data", creationDate: invoice.issuedAt, modificationDate: invoice.issuedAt, afRelationship: AFRelationship.Data });
  return pdf.save();
}
