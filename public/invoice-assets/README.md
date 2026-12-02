# Invoice runtime assets

- `sRGB.icc`: Apache PDFBox example sRGB profile; embedded copyright tag says
  "no copyright, use freely". Source:
  https://github.com/apache/pdfbox/blob/trunk/examples/src/main/resources/org/apache/pdfbox/resources/pdfa/sRGB.icc
  PDFBox license is included as ICC-LICENSE.txt.
- `Factur-X*.xsd`: MINIMUM profile for Factur-X 1.09 (ZUGFeRD 2.5.x), obtained from
  akretion/factur-x commit `d0c39409ec2d058ef461d1107791c5dce0f2e513`:
  https://github.com/akretion/factur-x/tree/d0c39409ec2d058ef461d1107791c5dce0f2e513/src/facturx/xsd_and_schematron/facturx-minimum
  Redistribution license is included as XML-LICENSE.txt. MINIMUM's structure is
  compatible with the 2.5.2 / 1.09.2 release.

These files contain no invoice or customer data. They are read at runtime from the
existing Docker `public` directory. Never replace a schema/profile version silently
for already issued XML documents.
