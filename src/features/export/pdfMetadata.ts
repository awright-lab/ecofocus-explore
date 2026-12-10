/** Normalize unsupported XML/PDF control characters and malformed UTF-16. */
function cleanPdfTitle(value: string): string {
  return [...value].map(character => {
    const code = character.codePointAt(0)!;
    if ((code < 32 && ![9, 10, 13].includes(code)) || (code >= 0xd800 && code <= 0xdfff) || code === 0xfffe || code === 0xffff) return "\ufffd";
    return character;
  }).join("");
}

/** PDF text strings use UTF-16BE prefixed by its byte order mark. */
export function pdfHexString(value: string): string {
  const title = cleanPdfTitle(value);
  return "FEFF" + Array.from({ length: title.length }, (_, i) => title.charCodeAt(i).toString(16).padStart(4, "0")).join("").toUpperCase();
}

/** XMP document metadata, without a PDF/UA conformance declaration. */
export function pdfXmpMetadata(title: string): string {
  const xml = cleanPdfTitle(title).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
  return `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/">
<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${xml}</rdf:li></rdf:Alt></dc:title>
<xmp:CreatorTool>InsightCanvas</xmp:CreatorTool>
</rdf:Description>
</rdf:RDF></x:xmpmeta>
<?xpacket end="w"?>`;
}
