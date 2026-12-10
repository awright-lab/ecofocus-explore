import { createPdfNarrativeFonts } from "./pdfNarrativeFonts";
import { pdfHexString, pdfXmpMetadata } from "./pdfMetadata";
import { checkExport, exportProgress, type ExportControl } from "./exportControl";
import { planPptxLayers } from "./pptxLayerPlan";
import { canvasHeight, canvasWidth } from "../builder/builderConstants";
import { slugifyFileName } from "../builder/components/CanvasRenderers";
import { buildPageVisualSvg, dataUrlToBytes, renderPageVisualImages, type SvgRasterizer } from "./pageVisualExport";
import { editableElementXml } from "./pptxEditableReconstruction";
import { buildNativePptxChartDescriptor, type PptxNativeChartDescriptor } from "./pptxNativeCharts";
import { buildZip } from "./zip";
import type { DashboardDraft, DashboardPage } from "../../../shared/types/dashboard";
import { assertExportResultsCurrent, assertSpreadsheetText, spreadsheetColumnName } from "./exportIntegrity";
import { buildXlsxWorkbookPlan } from "./xlsxWorkbookPlan";
export { buildXlsxWorkbookPlan } from "./xlsxWorkbookPlan";
export type { XlsxWorkbookSheet } from "./xlsxWorkbookPlan";

export type CoreExportTarget = "pptx" | "pdf" | "xlsx" | "json";

export interface CoreExportResult {
  target: CoreExportTarget;
  fileName: string;
  warnings: string[];
}

const xmlHeader = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const slideCx = 12192000;
const slideCy = 7239000;
const pdfPageWidth = 960;
const pdfPageHeight = Math.round((canvasHeight / canvasWidth) * pdfPageWidth);
const textEncoder = new TextEncoder();

function escapeXml(value: unknown) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    .replace(/\r/g, "&#13;");
}

function visiblePages(pages: DashboardPage[]) {
  return [...pages].sort((a, b) => a.order - b.order);
}

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

function pictureXml(name: string, shapeId: number, relationshipId: string) {
  return `<p:pic><p:nvPicPr><p:cNvPr id="${shapeId}" name="${escapeXml(name)}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${relationshipId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${slideCx}" cy="${slideCy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
}
function visualSlideXml(index: number, layers: string) {
  return `${xmlHeader}<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name="Slide ${index}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${layers}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

export async function buildPptxBlob(pages: DashboardPage[], rasterizeSvg?: SvgRasterizer, control?: ExportControl) {
  exportProgress(control, { stage: "preparing" });
  // Export is a read-only snapshot, including across asynchronous rasterization.
  const sortedPages = visiblePages(structuredClone(pages));
  assertExportResultsCurrent(sortedPages);
  sortedPages.forEach(page => buildPageVisualSvg(page));
  let nextChartId = 1;
  const slides: Array<{ xml: string; relationships: string; images: Array<{path:string;content:Uint8Array}>; charts:PptxNativeChartDescriptor[] }> = [];
  for (const [pageIndex,page] of sortedPages.entries()) {
    exportProgress(control, { stage: "rendering", completed: pageIndex, total: sortedPages.length });
    const plan=planPptxLayers(page), objects:string[]=[], relations:string[]=[], images:Array<{path:string;content:Uint8Array}>=[], charts:PptxNativeChartDescriptor[]=[];
    let shapeId=2, relationshipId=1;
    async function raster(name:string, options:Parameters<typeof renderPageVisualImages>[1], transparent:boolean) {
      checkExport(control);
      const image=(await renderPageVisualImages([page],{...options,rasterizeSvg,transparent}))[0];
      checkExport(control);
      if(transparent && !image.dataUrl.startsWith('data:image/png;base64,'))throw new Error('Transparent PowerPoint layers require PNG rasterization. No opaque replacement was exported.');
      const extension=image.dataUrl.startsWith('data:image/png;base64,')?'png':'jpg';
      const path=`ppt/media/page${pageIndex+1}-layer${images.length+1}.${extension}`,rid=`rId${relationshipId++}`;
      images.push({path,content:dataUrlToBytes(image.dataUrl)});
      relations.push(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${path.split('/').pop()}"/>`);
      objects.push(pictureXml(name,shapeId++,rid));
    }
    if(plan.mode==='complete_visual')await raster(`${page.title} visual fallback`,{},false);
    else for(const layer of plan.layers) {
      if(layer.kind==='element'&&layer.editable)objects.push(editableElementXml(layer.element,shapeId++));
      else if(layer.kind==='background')await raster(`${page.title} background`,{includeElement:()=>false,includeTile:()=>false},true);
      else if(layer.kind==='element')await raster(layer.element.name||layer.element.type,{includeBackground:false,includeElement:element=>element.id===layer.element.id,includeTile:()=>false},true);
      else {
        await raster(`${layer.tile.title||layer.tile.name}${layer.native?' context':''}`,{includeBackground:false,includeElement:()=>false,includeTile:tile=>tile.id===layer.tile.id,includeTileBody:()=>!layer.native},true);
        if(layer.native){
          const rid=`rId${relationshipId++}`,chart=buildNativePptxChartDescriptor(layer.tile,nextChartId++,shapeId++,rid);
          charts.push(chart);objects.push(chart.graphicFrameXml);
          relations.push(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${chart.chartId}.xml"/>`);
        }
      }
    }
    checkExport(control);
    slides.push({xml:visualSlideXml(pageIndex+1,objects.join('')),relationships:`${xmlHeader}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relations.join('')}<Relationship Id="rId${relationshipId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>`,images,charts});
  }
  exportProgress(control, { stage: "rendering", completed: sortedPages.length, total: sortedPages.length });
  exportProgress(control, { stage: "packaging" });
  const chartDescriptorsBySlide=slides.map(slide=>slide.charts);
  const slideIds=slides.map((_,index)=>`<p:sldId id="${256+index}" r:id="rId${index+1}"/>`).join('');
  const rels=slides.map((_,index)=>`<Relationship Id="rId${index+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${index+1}.xml"/>`).join('');
  const chartOverrides = chartDescriptorsBySlide.flat().map((chart) => `<Override PartName="/${chart.chartPath}" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`).join("");
  const overrides = slides.map((_, index) => `<Override PartName="/ppt/slides/slide${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join("");
  const files: Array<{ path: string; content: string | Uint8Array }> = [
    {
      path: "[Content_Types].xml",
      content: `${xmlHeader}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="png" ContentType="image/png"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>${overrides}${chartOverrides}</Types>`
    },
    {
      path: "_rels/.rels",
      content: `${xmlHeader}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>`
    },
    {
      path: "ppt/presentation.xml",
      content: `${xmlHeader}<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId${slides.length + 1}"/></p:sldMasterIdLst><p:sldIdLst>${slideIds}</p:sldIdLst><p:sldSz cx="${slideCx}" cy="${slideCy}" type="custom"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`
    },
    {
      path: "ppt/_rels/presentation.xml.rels",
      content: `${xmlHeader}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}<Relationship Id="rId${slides.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/></Relationships>`
    },
    {
      path: "ppt/slideMasters/slideMaster1.xml",
      content: `${xmlHeader}<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name="Master"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:sldLayoutIdLst><p:sldLayoutId id="1" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles/></p:sldMaster>`
    },
    {
      path: "ppt/slideMasters/_rels/slideMaster1.xml.rels",
      content: `${xmlHeader}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>`
    },
    {
      path: "ppt/slideLayouts/slideLayout1.xml",
      content: `${xmlHeader}<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank"><p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name="Layout"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld></p:sldLayout>`
    }
  ];

  slides.forEach((slide,index)=>{
    files.push({path:`ppt/slides/slide${index+1}.xml`,content:slide.xml});
    files.push({path:`ppt/slides/_rels/slide${index+1}.xml.rels`,content:slide.relationships});
    files.push(...slide.images);
    slide.charts.forEach(chart=>files.push({path:chart.chartPath,content:chart.chartXml}));
  });

  return new Blob([buildZip(files)], { type: "application/vnd.openxmlformats-officedocument.presentationml.presentation" });
}

function pdfObjectIds(pageIndex: number) {
  const base = 5 + pageIndex * 4;
  return {
    image: base,
    content: base + 1,
    page: base + 2,
    bookmark: base + 3,
  };
}

function addPdfPart(chunks: Uint8Array[], value: string | Uint8Array) {
  chunks.push(typeof value === "string" ? textEncoder.encode(value) : value);
}

function concatBytes(chunks: Uint8Array[]) {
  const length = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const output = new Uint8Array(length);
  let offset = 0;
  chunks.forEach((chunk) => {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  });
  return output;
}

export async function buildPdfBlob(pages: DashboardPage[], rasterizeSvg?: SvgRasterizer, control?: ExportControl, documentTitle = "InsightCanvas report") {
  exportProgress(control, { stage: "preparing" });
  assertExportResultsCurrent(pages);
  visiblePages(pages).forEach(page => buildPageVisualSvg(page));
  const orderedPages = visiblePages(pages);
  const pageImages = control ? [] : await renderPageVisualImages(orderedPages, { rasterizeSvg, includeSearchableNarrative: true });
  if (control) for (const [index, page] of orderedPages.entries()) {
    exportProgress(control, { stage: "rendering", completed: index, total: orderedPages.length });
    pageImages.push((await renderPageVisualImages([page], { rasterizeSvg, includeSearchableNarrative: true }))[0]);
    checkExport(control);
  }
  exportProgress(control, { stage: "rendering", completed: orderedPages.length, total: orderedPages.length });
  exportProgress(control, { stage: "packaging" });
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let byteOffset = 0;

  function push(value: string | Uint8Array) {
    addPdfPart(chunks, value);
    byteOffset += typeof value === "string" ? textEncoder.encode(value).byteLength : value.byteLength;
  }

  function objectStart(id: number) {
    offsets[id] = byteOffset;
    push(`${id} 0 obj\n`);
  }

  function objectEnd() {
    push("\nendobj\n");
  }

  push("%PDF-1.4\n");
  objectStart(1);
  const title = documentTitle.trim() || "InsightCanvas report";
  const infoId = 3;
  const metadataId = 4;
  const outlinesId = pageImages.length ? pdfObjectIds(pageImages.length - 1).bookmark + 1 : undefined;
  let maxObjectId = outlinesId ?? metadataId;
  const fonts = createPdfNarrativeFonts(() => ++maxObjectId);
  push(`<< /Type /Catalog /Pages 2 0 R /Metadata ${metadataId} 0 R /ViewerPreferences << /DisplayDocTitle true >>${outlinesId ? ` /Outlines ${outlinesId} 0 R` : ""} >>`);
  objectEnd();

  const pageIds = pageImages.map((_, index) => pdfObjectIds(index).page);
  objectStart(2);
  push(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`);
  objectEnd();

  objectStart(infoId);
  push(`<< /Title <${pdfHexString(title)}> /Creator (InsightCanvas) >>`);
  objectEnd();
  const metadata = textEncoder.encode(pdfXmpMetadata(title));
  objectStart(metadataId);
  push(`<< /Type /Metadata /Subtype /XML /Length ${metadata.byteLength} >>\nstream\n`);
  push(metadata);
  push("\nendstream");
  objectEnd();

  pageImages.forEach((image, index) => {
    const ids = pdfObjectIds(index);
    const bytes = dataUrlToBytes(image.dataUrl);
    objectStart(ids.image);
    push(`<< /Type /XObject /Subtype /Image /Width ${canvasWidth * 2} /Height ${canvasHeight * 2} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.byteLength} >>\nstream\n`);
    push(bytes);
    push("\nendstream");
    objectEnd();

    const overlay = fonts.overlay(image.textRuns ?? [], pdfPageWidth / canvasWidth, pdfPageHeight / canvasHeight, pdfPageHeight);
    const stream = `q\n${pdfPageWidth} 0 0 ${pdfPageHeight} 0 0 cm\n/Im${index + 1} Do\nQ${overlay.operators}`;
    objectStart(ids.content);
    push(`<< /Length ${textEncoder.encode(stream).byteLength} >>\nstream\n${stream}\nendstream`);
    objectEnd();

    objectStart(ids.page);
    push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pdfPageWidth} ${pdfPageHeight}] /Resources << /XObject << /Im${index + 1} ${ids.image} 0 R >>${overlay.resources} >> /Contents ${ids.content} 0 R >>`);
    objectEnd();

    objectStart(ids.bookmark);
    const name = image.title.trim() || `Page ${index + 1}`;
    const prev = index > 0 ? ` /Prev ${pdfObjectIds(index - 1).bookmark} 0 R` : "";
    const next = index + 1 < pageImages.length ? ` /Next ${pdfObjectIds(index + 1).bookmark} 0 R` : "";
    push(`<< /Title <${pdfHexString(name)}> /Parent ${outlinesId} 0 R /Dest [${ids.page} 0 R /Fit]${prev}${next} >>`);
    objectEnd();
  });

  if (outlinesId) {
    objectStart(outlinesId);
    push(`<< /Type /Outlines /Count ${pageImages.length} /First ${pdfObjectIds(0).bookmark} 0 R /Last ${pdfObjectIds(pageImages.length - 1).bookmark} 0 R >>`);
    objectEnd();
  }
  fonts.writeObjects(
    (id, value) => { objectStart(id); push(value); objectEnd(); },
    (id, bytes) => {
      objectStart(id);
      push(`<< /Length ${bytes.length} >>\nstream\n`);
      push(bytes);
      push("\nendstream");
      objectEnd();
    },
  );
  const xrefOffset = byteOffset;
  push(`xref\n0 ${maxObjectId + 1}\n0000000000 65535 f \n`);
  for (let id = 1; id <= maxObjectId; id += 1) {
    push(`${String(offsets[id] ?? 0).padStart(10, "0")} 00000 n \n`);
  }
  push(`trailer\n<< /Size ${maxObjectId + 1} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);
  const pdfBytes = concatBytes(chunks);
  return new Blob([pdfBytes.buffer], { type: "application/pdf" });
}

function worksheetXml(rows: Array<Array<string | number>>) {
  if (rows.length > 1048576) throw new Error("Excel supports at most 1,048,576 rows. Use JSON for this result.");
  const body = rows.map((row, rowIndex) => {
    const cells = row.map((cell, columnIndex) => {
      const ref = `${spreadsheetColumnName(columnIndex)}${rowIndex + 1}`;
      if (typeof cell === "number" && Number.isFinite(cell)) return `<c r="${ref}"><v>${cell}</v></c>`;
      assertSpreadsheetText(String(cell));
      return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell)}</t></is></c>`;
    }).join("");
    return `<row r="${rowIndex + 1}">${cells}</row>`;
  }).join("");

  return `${xmlHeader}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`;
}


export function buildXlsxBlob(dashboard: DashboardDraft, pages: DashboardPage[]) {
  const sheets = buildXlsxWorkbookPlan(dashboard, pages);
  const workbookSheets = sheets.map((sheet, index) => `<sheet name="${escapeXml(sheet.name || `Sheet ${index + 1}`)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join("");
  const workbookRels = sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join("");
  const overrides = sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("");
  const files = [
    {
      path: "[Content_Types].xml",
      content: `${xmlHeader}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${overrides}</Types>`
    },
    {
      path: "_rels/.rels",
      content: `${xmlHeader}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`
    },
    {
      path: "xl/workbook.xml",
      content: `${xmlHeader}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${workbookSheets}</sheets></workbook>`
    },
    {
      path: "xl/_rels/workbook.xml.rels",
      content: `${xmlHeader}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${workbookRels}</Relationships>`
    }
  ];

  sheets.forEach((sheet, index) => {
    files.push({ path: `xl/worksheets/sheet${index + 1}.xml`, content: worksheetXml(sheet.rows) });
  });

  return new Blob([buildZip(files)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

export async function exportCoreDocument(dashboard: DashboardDraft, pages: DashboardPage[], target: CoreExportTarget, control?: ExportControl): Promise<CoreExportResult> {
  checkExport(control);
  const baseName = slugifyFileName(dashboard.title);
  const warnings: string[] = [];
  if (target === "json") {
    throw new Error("JSON package export is handled by the legacy package exporter.");
  }
  if (target === "pptx") {
    warnings.push("PPTX reconstructs supported charts and objects. All analytical rows/series are retained; fonts, effects and Office layout need visual review.");
    const blob = await buildPptxBlob(pages, undefined, control);
    exportProgress(control, { stage: "download" });
    downloadBlob(blob, `${baseName}-${dashboard.status}.pptx`);
    return { target, fileName: `${baseName}-${dashboard.status}.pptx`, warnings };
  }
  if (target === "pdf") {
    warnings.push("PDF uses reconstructed page images. Supported standalone text boxes are searchable; chart and table artwork remains image-based. Review fonts, effects and layout.");
    const blob = await buildPdfBlob(pages, undefined, control, dashboard.title);
    exportProgress(control, { stage: "download" });
    downloadBlob(blob, `${baseName}-${dashboard.status}.pdf`);
    return { target, fileName: `${baseName}-${dashboard.status}.pdf`, warnings };
  }

  warnings.push("XLSX exports analytical tables, recorded evidence and authored narrative text; the canvas layout is not reproduced.");
  exportProgress(control, { stage: "packaging" });
  const blob = buildXlsxBlob(dashboard, pages);
  exportProgress(control, { stage: "download" });
  downloadBlob(blob, `${baseName}-analysis-${dashboard.status}.xlsx`);
  return { target, fileName: `${baseName}-analysis-${dashboard.status}.xlsx`, warnings };
}
