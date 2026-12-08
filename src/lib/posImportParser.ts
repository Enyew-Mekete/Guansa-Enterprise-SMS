import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import * as XLSX from 'xlsx';

if (typeof window !== 'undefined' && pdfjsLib.GlobalWorkerOptions) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

export interface ParsedPosSaleRow {
  rowKey: string;
  category: string;
  description: string;
  sku?: string;
  uom: string;
  quantity: number;
  unitPrice: number;
  totalBeforeTax: number;
  adds: number;
  discount: number;
  tax: number;
  grandTotal: number;
  customerName?: string;
  paymentMethod?: string;
  invoiceNumber?: string;
}

export interface ParsedPosSummaryTotals {
  totalBeforeTax?: number;
  totalAdditions?: number;
  totalDiscounts?: number;
  totalTax?: number;
  grandTotal?: number;
}

export interface ParsedPosImportResult {
  sourceFormat: 'EXCEL' | 'CSV' | 'PDF' | 'JSON';
  detectedLayout: 'PEDSPOS_CATEGORY_SUMMARY' | 'FLAT_POS_TABLE';
  reportTitle: string;
  reportDate: string;
  fileName: string;
  rows: ParsedPosSaleRow[];
  summaryTotals: ParsedPosSummaryTotals;
  warnings: string[];
}

function parseNumericCell(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (val === null || val === undefined) return 0;
  const cleaned = String(val)
    .replace(/,/g, '')
    .replace(/ETB/gi, '')
    .trim();
  if (!cleaned) return 0;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : 0;
}

function hasNumericValue(val: unknown): boolean {
  if (typeof val === 'number') return Number.isFinite(val);
  if (val === null || val === undefined) return false;
  const cleaned = String(val).replace(/,/g, '').replace(/ETB/gi, '').trim();
  return cleaned !== '' && /^-?\d+(\.\d+)?$/.test(cleaned);
}

function cleanText(val: unknown): string {
  return String(val ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isSummaryFooterLabel(text: string): boolean {
  const low = text.toLowerCase();
  return (
    low.startsWith('total before tax') ||
    low.startsWith('total additions') ||
    low.startsWith('total discounts') ||
    low.startsWith('total tax') ||
    low === 'grand total' ||
    low.startsWith('grand total')
  );
}

function extractCategoryNameFromCell(text: string): string | null {
  const m = text.match(/category\s+of\s*:\s*(.+)$/i);
  if (m && m[1]) return cleanText(m[1]);
  return null;
}

function computeParsedSummary(rows: ParsedPosSaleRow[]): ParsedPosSummaryTotals {
  const totalBeforeTax = Number(
    rows.reduce((s, r) => s + r.totalBeforeTax, 0).toFixed(2)
  );
  const totalAdditions = Number(rows.reduce((s, r) => s + r.adds, 0).toFixed(2));
  const totalDiscounts = Number(
    rows.reduce((s, r) => s + r.discount, 0).toFixed(2)
  );
  const totalTax = Number(rows.reduce((s, r) => s + r.tax, 0).toFixed(2));
  const grandTotal = Number(
    rows.reduce((s, r) => s + r.grandTotal, 0).toFixed(2)
  );
  return {
    totalBeforeTax,
    totalAdditions,
    totalDiscounts,
    totalTax,
    grandTotal,
  };
}

/**
 * Parses an Excel/CSV matrix exported from PEDSPOS CR V1.0.0 ("Sales Summary By Category")
 * or falls back to standard flat POS table parsing.
 */
function parseSpreadsheetMatrix(
  matrix: unknown[][],
  fileName: string,
  sourceFormat: 'EXCEL' | 'CSV'
): ParsedPosImportResult {
  let reportTitle = 'PEDSPOS Sales Summary';
  let reportDate = '';
  const warnings: string[] = [];

  // Detect if PEDSPOS Category Summary format
  let hasCategoryHeader = false;
  let hasPedsPosColumns = false;
  for (let r = 0; r < Math.min(matrix.length, 40); r++) {
    const row = matrix[r] || [];
    const joined = row.map(cleanText).filter(Boolean).join(' ');
    if (/sales summary by category/i.test(joined)) {
      reportTitle = 'Sales Summary By Category';
    }
    const dateMatch = joined.match(/^for\s*:\s*(.+)$/i);
    if (dateMatch && dateMatch[1]) {
      reportDate = cleanText(dateMatch[1]);
    }
    if (row.some((cell) => extractCategoryNameFromCell(cleanText(cell)) !== null)) {
      hasCategoryHeader = true;
    }
    const lowerCells = row.map((c) => cleanText(c).toLowerCase());
    if (
      lowerCells.includes('description') &&
      (lowerCells.includes('quantity') || lowerCells.includes('qty')) &&
      (lowerCells.includes('grand total') || lowerCells.includes('total'))
    ) {
      hasPedsPosColumns = true;
    }
  }

  if (hasCategoryHeader || hasPedsPosColumns) {
    const rows: ParsedPosSaleRow[] = [];
    const summaryTotals: ParsedPosSummaryTotals = {};
    let currentCategory = 'Uncategorized';
    let colMap: {
      description: number;
      uom: number;
      quantity: number;
      unitPrice: number;
      total: number;
      adds: number;
      discount: number;
      tax: number;
      grandTotal: number;
    } | null = null;

    for (let r = 0; r < matrix.length; r++) {
      const row = matrix[r] || [];
      const nonEmpty = row.map(cleanText).filter(Boolean);
      if (nonEmpty.length === 0) continue;

      // Check report title / date
      for (const cellText of nonEmpty) {
        if (/sales summary by category/i.test(cellText)) {
          reportTitle = cellText;
        }
        const dateMatch = cellText.match(/^for\s*:\s*(.+)$/i);
        if (dateMatch && dateMatch[1] && !reportDate) {
          reportDate = cleanText(dateMatch[1]);
        }
      }

      // Check category section header: "Category of : ..."
      let foundCat: string | null = null;
      for (const cell of row) {
        const cat = extractCategoryNameFromCell(cleanText(cell));
        if (cat) {
          foundCat = cat;
          break;
        }
      }
      if (foundCat) {
        currentCategory = foundCat;
        continue;
      }

      // Check column header row
      const lowerRow = row.map((c) => cleanText(c).toLowerCase());
      const descIdx = lowerRow.findIndex(
        (c) => c === 'description' || c === 'item' || c === 'product' || c === 'product name'
      );
      const qtyIdx = lowerRow.findIndex((c) => c === 'quantity' || c === 'qty');
      if (descIdx >= 0 && qtyIdx >= 0) {
        colMap = {
          description: descIdx,
          uom: lowerRow.findIndex((c) => c === 'uom' || c === 'unit'),
          quantity: qtyIdx,
          unitPrice: lowerRow.findIndex((c) => c === 'unit price' || c === 'price'),
          total: lowerRow.findIndex((c) => c === 'total' || c === 'subtotal'),
          adds: lowerRow.findIndex((c) => c === 'adds' || c.includes('serv')),
          discount: lowerRow.findIndex((c) => c === 'discount' || c === 'discounts'),
          tax: lowerRow.findIndex((c) => c === 'tax' || c === 'vat'),
          grandTotal: lowerRow.findIndex((c) => c === 'grand total'),
        };
        continue;
      }

      // Check summary footer rows (e.g., Total Before Tax, Total Tax, Grand Total)
      const summaryLabelIdx = row.findIndex((c) => isSummaryFooterLabel(cleanText(c)));
      if (summaryLabelIdx >= 0) {
        const lbl = cleanText(row[summaryLabelIdx]).toLowerCase();
        const numVal = row
          .slice(summaryLabelIdx + 1)
          .reverse()
          .find((c) => hasNumericValue(c));
        if (numVal !== undefined) {
          const v = parseNumericCell(numVal);
          if (lbl.startsWith('total before tax')) summaryTotals.totalBeforeTax = v;
          else if (lbl.startsWith('total additions')) summaryTotals.totalAdditions = v;
          else if (lbl.startsWith('total discounts')) summaryTotals.totalDiscounts = v;
          else if (lbl.startsWith('total tax')) summaryTotals.totalTax = v;
          else if (lbl.startsWith('grand total')) summaryTotals.grandTotal = v;
        }
        continue;
      }

      if (!colMap) continue;

      const description = cleanText(row[colMap.description]);
      const qtyCell = row[colMap.quantity];
      // Category subtotal rows have empty Description and empty Quantity!
      if (!description || !hasNumericValue(qtyCell)) continue;
      if (isSummaryFooterLabel(description)) continue;

      const quantity = parseNumericCell(qtyCell);
      if (quantity <= 0) continue;

      const uom = colMap.uom >= 0 ? cleanText(row[colMap.uom]) || 'pcs' : 'pcs';
      const unitPrice =
        colMap.unitPrice >= 0 ? parseNumericCell(row[colMap.unitPrice]) : 0;
      const totalRaw =
        colMap.total >= 0 ? parseNumericCell(row[colMap.total]) : 0;
      const adds = colMap.adds >= 0 ? parseNumericCell(row[colMap.adds]) : 0;
      const discount =
        colMap.discount >= 0 ? parseNumericCell(row[colMap.discount]) : 0;
      const taxRaw = colMap.tax >= 0 ? parseNumericCell(row[colMap.tax]) : 0;
      const grandTotalRaw =
        colMap.grandTotal >= 0 ? parseNumericCell(row[colMap.grandTotal]) : 0;

      const totalBeforeTax =
        totalRaw > 0 ? totalRaw : Number((quantity * unitPrice).toFixed(2));
      const resolvedUnitPrice =
        unitPrice > 0
          ? unitPrice
          : Number((totalBeforeTax / quantity).toFixed(2));
      const tax =
        taxRaw > 0 || grandTotalRaw === 0
          ? taxRaw
          : Math.max(0, Number((grandTotalRaw - totalBeforeTax - adds + discount).toFixed(2)));
      const grandTotal =
        grandTotalRaw > 0
          ? grandTotalRaw
          : Number((totalBeforeTax + adds - discount + tax).toFixed(2));

      rows.push({
        rowKey: `row-${r}-${rows.length}`,
        category: currentCategory,
        description,
        uom,
        quantity,
        unitPrice: resolvedUnitPrice,
        totalBeforeTax,
        adds,
        discount,
        tax,
        grandTotal,
      });
    }

    const computed = computeParsedSummary(rows);
    return {
      sourceFormat,
      detectedLayout: 'PEDSPOS_CATEGORY_SUMMARY',
      reportTitle,
      reportDate,
      fileName,
      rows,
      summaryTotals: {
        totalBeforeTax: summaryTotals.totalBeforeTax ?? computed.totalBeforeTax,
        totalAdditions: summaryTotals.totalAdditions ?? computed.totalAdditions,
        totalDiscounts: summaryTotals.totalDiscounts ?? computed.totalDiscounts,
        totalTax: summaryTotals.totalTax ?? computed.totalTax,
        grandTotal: summaryTotals.grandTotal ?? computed.grandTotal,
      },
      warnings,
    };
  }

  // Fallback: Standard Flat POS Table
  const ws = XLSX.utils.aoa_to_sheet(matrix);
  const jsonRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, {defval: ''});
  const rows: ParsedPosSaleRow[] = [];
  for (let i = 0; i < jsonRows.length; i++) {
    const raw = jsonRows[i];
    const lookup = new Map<string, unknown>();
    for (const [k, v] of Object.entries(raw)) {
      lookup.set(k.trim().toLowerCase(), v);
    }
    const description = cleanText(
      lookup.get('description') ||
        lookup.get('productname') ||
        lookup.get('product name') ||
        lookup.get('product') ||
        lookup.get('item') ||
        lookup.get('name')
    );
    const sku = cleanText(lookup.get('sku') || lookup.get('barcode'));
    const quantity = parseNumericCell(
      lookup.get('quantity') ?? lookup.get('qty') ?? 1
    );
    if ((!description && !sku) || quantity <= 0) continue;

    const unitPrice = parseNumericCell(
      lookup.get('unitprice') ?? lookup.get('unit price') ?? lookup.get('price') ?? 0
    );
    const totalBeforeTax =
      parseNumericCell(lookup.get('total') ?? lookup.get('subtotal') ?? 0) ||
      Number((quantity * unitPrice).toFixed(2));
    const adds = parseNumericCell(lookup.get('adds') ?? lookup.get('servicecharge') ?? 0);
    const discount = parseNumericCell(
      lookup.get('discount') ?? lookup.get('discountvalue') ?? 0
    );
    const tax = parseNumericCell(lookup.get('tax') ?? lookup.get('vat') ?? 0);
    const grandTotal =
      parseNumericCell(lookup.get('grand total') ?? lookup.get('grandtotal') ?? lookup.get('totalamount') ?? 0) ||
      Number((Math.max(0, totalBeforeTax + adds - discount) + tax).toFixed(2));

    rows.push({
      rowKey: `flat-${i}`,
      category: cleanText(lookup.get('category') || lookup.get('categoryname') || 'POS Import') || 'POS Import',
      description: description || sku,
      sku: sku || undefined,
      uom: cleanText(lookup.get('uom') || lookup.get('unit') || 'pcs') || 'pcs',
      quantity,
      unitPrice: unitPrice > 0 ? unitPrice : Number((totalBeforeTax / quantity).toFixed(2)),
      totalBeforeTax,
      adds,
      discount,
      tax,
      grandTotal,
      customerName: cleanText(lookup.get('customername') || lookup.get('customer')) || undefined,
      paymentMethod: cleanText(lookup.get('paymentmethod') || lookup.get('payment')) || undefined,
      invoiceNumber: cleanText(lookup.get('invoicenumber') || lookup.get('invoice')) || undefined,
    });
  }

  return {
    sourceFormat,
    detectedLayout: 'FLAT_POS_TABLE',
    reportTitle: 'Standard POS Export',
    reportDate: '',
    fileName,
    rows,
    summaryTotals: computeParsedSummary(rows),
    warnings,
  };
}

interface PdfCell {
  x: number;
  text: string;
}

interface PdfLine {
  page: number;
  y: number;
  cells: PdfCell[];
  fullText: string;
}

type PdfBandType = 'DESC_UOM' | 'QTY_PRICE_TOTAL' | 'DISC_TAX_GRAND' | 'FULL_ROW' | 'UNKNOWN';

function classifyPdfPage(lines: PdfLine[]): PdfBandType {
  const allText = lines.map((l) => l.fullText.toLowerCase()).join('\n');
  const hasDesc = /\bdescription\b/.test(allText);
  const hasQty = /\bquantity\b|\bqty\b/.test(allText);
  const hasTax = /\bgrand\s+total\b/.test(allText) && /\btax\b/.test(allText);
  if (hasDesc && hasQty && hasTax) return 'FULL_ROW';
  if (hasDesc && !hasQty && !hasTax) return 'DESC_UOM';
  if (hasQty && !hasDesc) return 'QTY_PRICE_TOTAL';
  if (hasTax && !hasDesc && !hasQty) return 'DISC_TAX_GRAND';
  return 'UNKNOWN';
}

function parseNumsFromCells(cells: PdfCell[]): number[] {
  const nums: number[] = [];
  for (const c of cells) {
    // Handle cases where two numbers share one text chunk separated by spaces
    const parts = c.text.trim().split(/\s+/);
    for (const part of parts) {
      if (hasNumericValue(part)) {
        nums.push(parseNumericCell(part));
      }
    }
  }
  return nums;
}

function isPdfHeaderOrFooterLine(text: string): boolean {
  const low = text.trim().toLowerCase();
  if (!low) return true;
  if (low.startsWith('sales summary by category')) return true;
  if (/^for\s*:/i.test(low)) return true;
  if (/^sa$|^fo$/i.test(low)) return true;
  if (extractCategoryNameFromCell(text) !== null) return true;
  if (
    /\bdescription\b/i.test(low) &&
    (/\buom\b/i.test(low) || /\bquantity\b/i.test(low))
  ) {
    return true;
  }
  if (/\bquantity\b/i.test(low) && /\bunit price\b/i.test(low)) return true;
  if (/\bdiscount\b/i.test(low) && /\btax\b/i.test(low) && /\bgrand total\b/i.test(low)) {
    return true;
  }
  if (isSummaryFooterLabel(low)) return true;
  return false;
}

/**
 * Parses PDF exports from PEDSPOS CR V1.0.0 — supporting BOTH:
 * 1. Wide/Landscape single-table PDFs (all columns on one row)
 * 2. Horizontally-split Excel-to-PDF exports (like portrait print where Band 1 = Desc/UOM,
 *    Band 2 = Qty/UnitPrice/Total/Adds, Band 3 = Discount/Tax/GrandTotal across paired pages)
 */
async function parsePdfFile(file: File): Promise<ParsedPosImportResult> {
  const buf = await file.arrayBuffer();
  const data = new Uint8Array(buf);
  const doc = await pdfjsLib.getDocument({data}).promise;

  const pageLines: PdfLine[][] = [];
  let reportTitle = 'Sales Summary By Category';
  let reportDate = '';
  const warnings: string[] = [];

  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const yBuckets = new Map<number, PdfCell[]>();

    for (const rawItem of tc.items as Array<{str?: string; transform?: number[]}>) {
      const text = cleanText(rawItem.str);
      if (!text || !Array.isArray(rawItem.transform)) continue;
      const x = Math.round(rawItem.transform[4]);
      const yRaw = rawItem.transform[5];
      // Group text elements within 3.5pt vertical tolerance
      let matchedY: number | null = null;
      for (const existingY of yBuckets.keys()) {
        if (Math.abs(existingY - yRaw) <= 3.5) {
          matchedY = existingY;
          break;
        }
      }
      const bucketKey = matchedY ?? Math.round(yRaw);
      const arr = yBuckets.get(bucketKey) || [];
      arr.push({x, text});
      yBuckets.set(bucketKey, arr);
    }

    const sortedYs = [...yBuckets.entries()].sort((a, b) => b[0] - a[0]);
    const lines: PdfLine[] = sortedYs.map(([y, cells]) => {
      cells.sort((a, b) => a.x - b.x);
      const fullText = cells.map((c) => c.text).join(' ');
      if (/sales summary by category/i.test(fullText)) {
        reportTitle = cleanText(fullText);
      }
      const dm = fullText.match(/^for\s*:\s*(.+)$/i);
      if (dm && dm[1] && !reportDate) {
        reportDate = cleanText(dm[1]);
      }
      return {page: p, y, cells, fullText};
    });
    pageLines.push(lines);
  }

  const pageTypes = pageLines.map(classifyPdfPage);
  const descPages = pageLines
    .map((lines, idx) => ({lines, idx, type: pageTypes[idx]}))
    .filter((p) => p.type === 'DESC_UOM');
  const qtyPages = pageLines
    .map((lines, idx) => ({lines, idx, type: pageTypes[idx]}))
    .filter((p) => p.type === 'QTY_PRICE_TOTAL');
  const taxPages = pageLines
    .map((lines, idx) => ({lines, idx, type: pageTypes[idx]}))
    .filter((p) => p.type === 'DISC_TAX_GRAND');

  const rows: ParsedPosSaleRow[] = [];
  const summaryTotals: ParsedPosSummaryTotals = {};

  // Case 1: Horizontally-split multi-band Excel-to-PDF export (e.g., 2+2+2 pages)
  if (descPages.length > 0 && qtyPages.length > 0) {
    // Also scan for summary footer numbers on the last tax/qty page
    if (taxPages.length > 0) {
      const lastTaxLines = taxPages[taxPages.length - 1].lines;
      const tailNums: number[] = [];
      // Look at lines near bottom after last Category subtotal
      for (const l of lastTaxLines) {
        const nums = parseNumsFromCells(l.cells);
        if (nums.length === 1) {
          tailNums.push(nums[0]);
        }
      }
      if (tailNums.length >= 5) {
        const last5 = tailNums.slice(-5);
        summaryTotals.totalBeforeTax = last5[0];
        summaryTotals.totalAdditions = last5[1];
        summaryTotals.totalDiscounts = last5[2];
        summaryTotals.totalTax = last5[3];
        summaryTotals.grandTotal = last5[4];
      }
    }

    let currentCategory = 'Uncategorized';
    for (let bandPageIdx = 0; bandPageIdx < descPages.length; bandPageIdx++) {
      const dPage = descPages[bandPageIdx].lines;
      const qPage = qtyPages[bandPageIdx]?.lines || [];
      const tPage = taxPages[bandPageIdx]?.lines || [];

      const findLineByY = (lines: PdfLine[], targetY: number): PdfLine | undefined => {
        let best: PdfLine | undefined;
        let bestDist = 6.5;
        for (const l of lines) {
          const dist = Math.abs(l.y - targetY);
          if (dist <= bestDist) {
            bestDist = dist;
            best = l;
          }
        }
        return best;
      };

      for (const dLine of dPage) {
        const cat = extractCategoryNameFromCell(dLine.fullText);
        if (cat) {
          currentCategory = cat;
          continue;
        }
        if (isPdfHeaderOrFooterLine(dLine.fullText)) continue;

        // Description + UOM row: usually 2 cells (description on left, UOM on right)
        // or single cell if UOM missing
        const cells = dLine.cells;
        const uomCandidate =
          cells.length >= 2 && cells[cells.length - 1].text.length <= 12
            ? cells[cells.length - 1].text
            : 'pcs';
        const description =
          cells.length >= 2 && cells[cells.length - 1].text.length <= 12
            ? cells
                .slice(0, -1)
                .map((c) => c.text)
                .join(' ')
            : dLine.fullText;

        if (!description || isSummaryFooterLabel(description)) continue;

        const qLine = findLineByY(qPage, dLine.y);
        const tLine = findLineByY(tPage, dLine.y);

        const qNums = qLine ? parseNumsFromCells(qLine.cells) : [];
        const tNums = tLine ? parseNumsFromCells(tLine.cells) : [];

        if (qNums.length < 2) continue;

        const quantity = qNums[0];
        if (quantity <= 0) continue;
        const unitPrice = qNums[1];
        const totalBeforeTax =
          qNums.length >= 3 ? qNums[2] : Number((quantity * unitPrice).toFixed(2));
        const adds = qNums.length >= 4 ? qNums[3] : 0;

        let discount = 0;
        let tax = 0;
        let grandTotal = 0;
        if (tNums.length >= 3) {
          discount = tNums[0];
          tax = tNums[1];
          grandTotal = tNums[2];
        } else if (tNums.length === 2) {
          tax = tNums[0];
          grandTotal = tNums[1];
        } else {
          tax = Number((Math.max(0, totalBeforeTax + adds - discount) * 0.15).toFixed(2));
          grandTotal = Number((totalBeforeTax + adds - discount + tax).toFixed(2));
        }

        rows.push({
          rowKey: `pdf-${bandPageIdx}-${dLine.y}-${rows.length}`,
          category: currentCategory,
          description: cleanText(description),
          uom: cleanText(uomCandidate) || 'pcs',
          quantity,
          unitPrice,
          totalBeforeTax,
          adds,
          discount,
          tax,
          grandTotal,
        });
      }
    }

    const computed = computeParsedSummary(rows);
    return {
      sourceFormat: 'PDF',
      detectedLayout: 'PEDSPOS_CATEGORY_SUMMARY',
      reportTitle,
      reportDate,
      fileName: file.name,
      rows,
      summaryTotals: {
        totalBeforeTax: summaryTotals.totalBeforeTax ?? computed.totalBeforeTax,
        totalAdditions: summaryTotals.totalAdditions ?? computed.totalAdditions,
        totalDiscounts: summaryTotals.totalDiscounts ?? computed.totalDiscounts,
        totalTax: summaryTotals.totalTax ?? computed.totalTax,
        grandTotal: summaryTotals.grandTotal ?? computed.grandTotal,
      },
      warnings,
    };
  }

  // Case 2: Landscape / Single-table PDF (all columns on the same line)
  let currentCategory = 'Uncategorized';
  let sawCategory = false;
  for (const lines of pageLines) {
    for (const line of lines) {
      const cat = extractCategoryNameFromCell(line.fullText);
      if (cat) {
        currentCategory = cat;
        sawCategory = true;
        continue;
      }

      if (isSummaryFooterLabel(line.fullText)) {
        const nums = parseNumsFromCells(line.cells);
        const lastNum = nums[nums.length - 1];
        if (lastNum !== undefined) {
          const low = line.fullText.toLowerCase();
          if (low.startsWith('total before tax')) summaryTotals.totalBeforeTax = lastNum;
          else if (low.startsWith('total additions')) summaryTotals.totalAdditions = lastNum;
          else if (low.startsWith('total discounts')) summaryTotals.totalDiscounts = lastNum;
          else if (low.startsWith('total tax')) summaryTotals.totalTax = lastNum;
          else if (low.startsWith('grand total')) summaryTotals.grandTotal = lastNum;
        }
        continue;
      }

      if (isPdfHeaderOrFooterLine(line.fullText)) continue;

      // Split left text cells from trailing numeric cells
      const firstNumIdx = line.cells.findIndex((c) => hasNumericValue(c.text));
      if (firstNumIdx <= 0) continue; // Subtotal rows have no description before numbers

      const textCells = line.cells.slice(0, firstNumIdx);
      const numCells = line.cells.slice(firstNumIdx);
      const nums = parseNumsFromCells(numCells);
      if (nums.length < 2) continue;

      const uom =
        textCells.length >= 2 && textCells[textCells.length - 1].text.length <= 12
          ? textCells[textCells.length - 1].text
          : 'pcs';
      const description =
        textCells.length >= 2 && textCells[textCells.length - 1].text.length <= 12
          ? textCells
              .slice(0, -1)
              .map((c) => c.text)
              .join(' ')
          : textCells.map((c) => c.text).join(' ');

      if (!description || isSummaryFooterLabel(description)) continue;

      const quantity = nums[0];
      if (quantity <= 0) continue;
      const unitPrice = nums[1];
      const totalBeforeTax =
        nums.length >= 3 ? nums[2] : Number((quantity * unitPrice).toFixed(2));
      const adds = nums.length >= 7 ? nums[3] : 0;
      const discount = nums.length >= 7 ? nums[4] : 0;
      const tax =
        nums.length >= 7
          ? nums[5]
          : nums.length >= 5
          ? nums[nums.length - 2]
          : 0;
      const grandTotal =
        nums.length >= 7
          ? nums[6]
          : nums.length >= 4
          ? nums[nums.length - 1]
          : Number((totalBeforeTax + adds - discount + tax).toFixed(2));

      rows.push({
        rowKey: `pdf-full-${line.page}-${line.y}-${rows.length}`,
        category: currentCategory,
        description: cleanText(description),
        uom: cleanText(uom) || 'pcs',
        quantity,
        unitPrice,
        totalBeforeTax,
        adds,
        discount,
        tax,
        grandTotal,
      });
    }
  }

  if (rows.length === 0) {
    warnings.push(
      'Could not extract line items from this PDF. Please verify the file is a text-based PDF (not a scanned image) exported from PEDSPOS or Excel.'
    );
  }

  const computed = computeParsedSummary(rows);
  return {
    sourceFormat: 'PDF',
    detectedLayout: sawCategory ? 'PEDSPOS_CATEGORY_SUMMARY' : 'FLAT_POS_TABLE',
    reportTitle,
    reportDate,
    fileName: file.name,
    rows,
    summaryTotals: {
      totalBeforeTax: summaryTotals.totalBeforeTax ?? computed.totalBeforeTax,
      totalAdditions: summaryTotals.totalAdditions ?? computed.totalAdditions,
      totalDiscounts: summaryTotals.totalDiscounts ?? computed.totalDiscounts,
      totalTax: summaryTotals.totalTax ?? computed.totalTax,
      grandTotal: summaryTotals.grandTotal ?? computed.grandTotal,
    },
    warnings,
  };
}

async function parseJsonFile(file: File): Promise<ParsedPosImportResult> {
  const text = await file.text();
  const parsed = JSON.parse(text) as unknown;
  const rawList: Array<Record<string, unknown>> = Array.isArray(parsed)
    ? (parsed as Array<Record<string, unknown>>)
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as any).rows)
    ? ((parsed as any).rows as Array<Record<string, unknown>>)
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as any).items)
    ? ((parsed as any).items as Array<Record<string, unknown>>)
    : [];

  const rows: ParsedPosSaleRow[] = [];
  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    const description = cleanText(
      item.description || item.productName || item.name || item.item || item.sku
    );
    const quantity = parseNumericCell(item.quantity ?? item.qty ?? 1);
    if (!description || quantity <= 0) continue;
    const unitPrice = parseNumericCell(item.unitPrice ?? item.price ?? 0);
    const totalBeforeTax =
      parseNumericCell(item.totalBeforeTax ?? item.total ?? item.subtotal ?? 0) ||
      Number((quantity * unitPrice).toFixed(2));
    const adds = parseNumericCell(item.adds ?? 0);
    const discount = parseNumericCell(item.discount ?? 0);
    const tax = parseNumericCell(item.tax ?? 0);
    const grandTotal =
      parseNumericCell(item.grandTotal ?? item.totalAmount ?? 0) ||
      Number((Math.max(0, totalBeforeTax + adds - discount) + tax).toFixed(2));

    rows.push({
      rowKey: `json-${i}`,
      category: cleanText(item.category || 'POS Import') || 'POS Import',
      description,
      sku: item.sku ? cleanText(item.sku) : undefined,
      uom: cleanText(item.uom || item.unit || 'pcs') || 'pcs',
      quantity,
      unitPrice: unitPrice > 0 ? unitPrice : Number((totalBeforeTax / quantity).toFixed(2)),
      totalBeforeTax,
      adds,
      discount,
      tax,
      grandTotal,
      customerName: item.customerName ? cleanText(item.customerName) : undefined,
      paymentMethod: item.paymentMethod ? cleanText(item.paymentMethod) : undefined,
      invoiceNumber: item.invoiceNumber ? cleanText(item.invoiceNumber) : undefined,
    });
  }

  return {
    sourceFormat: 'JSON',
    detectedLayout: 'FLAT_POS_TABLE',
    reportTitle: 'JSON POS Sales Export',
    reportDate: '',
    fileName: file.name,
    rows,
    summaryTotals: computeParsedSummary(rows),
    warnings: [],
  };
}

export async function parsePosSalesImportFile(
  file: File
): Promise<ParsedPosImportResult> {
  const nameLower = file.name.toLowerCase();
  if (nameLower.endsWith('.pdf')) {
    return parsePdfFile(file);
  }
  if (nameLower.endsWith('.json')) {
    return parseJsonFile(file);
  }

  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, {type: 'array'});
  const firstSheet = wb.SheetNames[0];
  if (!firstSheet) {
    return {
      sourceFormat: nameLower.endsWith('.csv') || nameLower.endsWith('.tsv') ? 'CSV' : 'EXCEL',
      detectedLayout: 'FLAT_POS_TABLE',
      reportTitle: 'POS Import',
      reportDate: '',
      fileName: file.name,
      rows: [],
      summaryTotals: {},
      warnings: ['Uploaded file contains no worksheets or rows.'],
    };
  }
  const ws = wb.Sheets[firstSheet];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, {
    header: 1,
    defval: '',
    raw: true,
  });
  const sourceFormat: 'EXCEL' | 'CSV' =
    nameLower.endsWith('.csv') || nameLower.endsWith('.tsv') || nameLower.endsWith('.txt')
      ? 'CSV'
      : 'EXCEL';
  return parseSpreadsheetMatrix(matrix, file.name, sourceFormat);
}
