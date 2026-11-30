# External ZUGFeRD format validation

The application validates generated XML against the bundled MINIMUM XSD before
persisting it. The XSLT here additionally checks the profile's Schematron rules.
It and its code database come from the same source/revision as the XSDs; see
`public/invoice-assets/README.md` and `XML-LICENSE.txt` there.

To validate a synthetic XML fixture locally with Saxon HE (12.x plus xmlresolver):

```powershell
java -cp "<saxon.jar>;<xmlresolver.jar>" net.sf.saxon.Transform `
  -s:<invoice.xml> -xsl:scripts/invoice-validation/Factur-X_1.09_MINIMUM.xsl `
  -o:<report.xml>
```

On Linux use `:` instead of `;` in the classpath. The SVRL report must have no
`failed-assert` elements. To check the PDF container with veraPDF:

```powershell
verapdf --flavour 3b --format xml <invoice.pdf>
```

The validation report must state `isCompliant="true"`. Extract `factur-x.xml` from
the PDF and compare its UTF-8 bytes and SHA-256 with the InvoiceXml record when
checking attachment integrity. Do not upload customer invoices to public validators.

These tools and fixture PDFs are development utilities, not production runtime
dependencies. Use temporary directories for local artifacts; no generated PDF is
checked into this repository.
