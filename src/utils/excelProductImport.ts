import * as XLSX from 'xlsx';
import { ImportedProductSeed } from '../types/pos';

export type SystemProductField =
  | 'name'
  | 'costPrice'
  | 'sellingPrice'
  | 'stock'
  | 'category'
  | 'lowStockThreshold'
  | 'isQuickPick'
  | 'barcode';

export interface SystemFieldSpec {
  key: SystemProductField;
  label: string;
  required: boolean;
  description: string;
}

export const SYSTEM_PRODUCT_FIELDS: SystemFieldSpec[] = [
  {
    key: 'name',
    label: 'Product Name',
    required: true,
    description: 'Item name shown at checkout',
  },
  {
    key: 'costPrice',
    label: 'Buying Price',
    required: true,
    description: 'Unit cost for profit tracking',
  },
  {
    key: 'sellingPrice',
    label: 'Selling Price',
    required: true,
    description: 'Retail price charged to customers',
  },
  {
    key: 'stock',
    label: 'Stock Quantity',
    required: true,
    description: 'Opening units available in store',
  },
  {
    key: 'category',
    label: 'Category',
    required: false,
    description: 'Defaults to General if omitted',
  },
  {
    key: 'lowStockThreshold',
    label: 'Low Stock Alert',
    required: false,
    description: 'Defaults to 10 units if omitted',
  },
  {
    key: 'isQuickPick',
    label: 'Quick Pick',
    required: false,
    description: 'Yes/No (defaults to No)',
  },
  {
    key: 'barcode',
    label: 'Barcode',
    required: false,
    description: 'EAN / UPC / SKU code for scanner checkout',
  },
];

export interface ColumnMatchInfo {
  field: SystemProductField;
  label: string;
  required: boolean;
  columnIndex: number | null;
  sourceHeader: string | null;
  autoMatched: boolean;
}

export interface SpreadsheetRowError {
  rowNumber: number;
  message: string;
}

export interface SpreadsheetImportAnalysis {
  fileName: string;
  headerRowIndex: number;
  rawHeaders: string[];
  rawRowCount: number;
  mapping: Record<SystemProductField, number | null>;
  fieldStatuses: ColumnMatchInfo[];
  missingRequiredFields: SystemFieldSpec[];
  wasDisorganizedAndArranged: boolean;
  disorganizedReasons: string[];
  rowErrors: SpreadsheetRowError[];
  arrangedProducts: ImportedProductSeed[];
  isValid: boolean;
}

const FIELD_ALIASES: Record<SystemProductField, string[]> = {
  name: [
    'product name',
    'item name',
    'product',
    'item',
    'name',
    'goods',
    'product title',
    'title',
    'sku name',
    'description',
    'merchandise',
    'article',
  ],
  costPrice: [
    'buying price',
    'cost price',
    'cost',
    'buy price',
    'purchase price',
    'unit cost',
    'wholesale price',
    'buying',
    'cp',
    'bp',
  ],
  sellingPrice: [
    'selling price',
    'sell price',
    'retail price',
    'unit price',
    'price',
    'sale price',
    'sp',
    'rate',
    'selling',
  ],
  stock: [
    'stock quantity',
    'opening stock',
    'stock qty',
    'stock',
    'quantity',
    'qty',
    'in stock',
    'units',
    'count',
    'available',
    'on hand',
    'inventory',
    'balance',
  ],
  category: ['category', 'cat', 'department', 'group', 'section', 'type'],
  lowStockThreshold: [
    'low stock alert',
    'low stock threshold',
    'low stock',
    'reorder level',
    'min stock',
    'minimum stock',
    'alert level',
    'threshold',
    'min qty',
  ],
  isQuickPick: ['quick pick', 'quickpick', 'favorite', 'favourite', 'popular', 'pinned'],
  barcode: ['barcode', 'bar code', 'ean', 'ean13', 'upc', 'sku', 'gtin', 'item code'],
};

function normalizeHeader(value: unknown): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ') // drop units like (UGX) or (pcs)
    .replace(/[_\-/.]+/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreHeaderForField(
  rawHeader: string,
  field: SystemProductField
): number {
  const norm = normalizeHeader(rawHeader);
  if (!norm) return 0;

  const aliases = FIELD_ALIASES[field];

  // Exact match against known aliases
  const exactIdx = aliases.indexOf(norm);
  if (exactIdx !== -1) {
    return 100 - exactIdx;
  }

  // Disambiguate "price" vs "buying price" vs "selling price"
  if (field === 'costPrice' && norm.includes('sell')) return 0;
  if (field === 'sellingPrice' && (norm.includes('buy') || norm.includes('cost') || norm.includes('purch'))) {
    return 0;
  }
  if (field === 'stock' && (norm.includes('low') || norm.includes('min') || norm.includes('alert') || norm.includes('thresh'))) {
    return 0;
  }
  if (field === 'name' && (norm.includes('cat') || norm.includes('group') || norm.includes('branch'))) {
    return 0;
  }

  // Token/phrase inclusion match
  for (let i = 0; i < aliases.length; i++) {
    const alias = aliases[i];
    if (alias.length >= 3 && (norm.includes(alias) || alias.includes(norm))) {
      return Math.max(45, 78 - i * 3);
    }
  }

  return 0;
}

function parseMoneyNumber(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  const str = String(raw ?? '').trim();
  if (!str) return null;
  // Strip currency codes/symbols/commas like "UGX 4,500/=" -> "4500"
  const cleaned = str
    .replace(/ugx|shs|usd|eur|kes|tzs|\/=|-/gi, '')
    .replace(/,/g, '')
    .replace(/\s+/g, '');
  const match = /-?\d+(\.\d+)?/.exec(cleaned);
  if (!match) return null;
  const num = Number(match[0]);
  return Number.isFinite(num) ? num : null;
}

function parseStockInteger(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.floor(raw) : null;
  }
  const str = String(raw ?? '').trim();
  if (!str) return null;
  const cleaned = str.replace(/,/g, '');
  const match = /-?\d+(\.\d+)?/.exec(cleaned);
  if (!match) return null;
  const num = Math.floor(Number(match[0]));
  return Number.isFinite(num) ? num : null;
}

function parseQuickPickFlag(raw: unknown): boolean {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw === 1;
  const s = String(raw ?? '').trim().toLowerCase();
  return s === 'yes' || s === 'true' || s === '1' || s === 'y';
}

function isRowEmpty(row: unknown[]): boolean {
  return row.every((cell) => String(cell ?? '').trim() === '');
}

/**
 * Locate the true header row (handles spreadsheets with leading title banners or blank rows)
 */
function detectHeaderRowIndex(grid: unknown[][]): number {
  const limit = Math.min(grid.length, 10);
  let bestRow = 0;
  let bestScore = -1;

  for (let r = 0; r < limit; r++) {
    const row = grid[r] ?? [];
    if (isRowEmpty(row)) continue;

    let rowScore = 0;
    const matchedFields = new Set<SystemProductField>();
    const nonEmptyCells = row.filter((c) => String(c ?? '').trim() !== '').length;

    for (const cell of row) {
      const text = String(cell ?? '').trim();
      if (!text) continue;
      let cellBestField: SystemProductField | null = null;
      let cellBestScore = 0;
      for (const spec of SYSTEM_PRODUCT_FIELDS) {
        const s = scoreHeaderForField(text, spec.key);
        if (s > cellBestScore) {
          cellBestScore = s;
          cellBestField = spec.key;
        }
      }
      if (cellBestField && cellBestScore >= 45 && !matchedFields.has(cellBestField)) {
        matchedFields.add(cellBestField);
        rowScore += cellBestScore;
      }
    }

    // Prefer rows that have multiple header-like text cells matching system fields
    const combinedScore = rowScore + Math.min(nonEmptyCells, 6) * 2;
    if (combinedScore > bestScore) {
      bestScore = combinedScore;
      bestRow = r;
    }
  }

  return bestRow;
}

function detectAutoColumnMapping(
  rawHeaders: string[]
): Record<SystemProductField, number | null> {
  const candidates: Array<{
    field: SystemProductField;
    colIdx: number;
    score: number;
  }> = [];

  rawHeaders.forEach((header, colIdx) => {
    for (const spec of SYSTEM_PRODUCT_FIELDS) {
      const score = scoreHeaderForField(header, spec.key);
      if (score >= 45) {
        candidates.push({ field: spec.key, colIdx, score });
      }
    }
  });

  // Assign highest-confidence column matches greedily without reusing the same column
  candidates.sort((a, b) => b.score - a.score);

  const mapping: Record<SystemProductField, number | null> = {
    name: null,
    costPrice: null,
    sellingPrice: null,
    stock: null,
    category: null,
    lowStockThreshold: null,
    isQuickPick: null,
    barcode: null,
  };
  const usedCols = new Set<number>();

  for (const cand of candidates) {
    if (mapping[cand.field] !== null) continue;
    if (usedCols.has(cand.colIdx)) continue;
    mapping[cand.field] = cand.colIdx;
    usedCols.add(cand.colIdx);
  }

  return mapping;
}

export function analyzeAndArrangeSpreadsheet(
  rawGrid: unknown[][],
  fileName: string,
  manualOverrides?: Partial<Record<SystemProductField, number | null>>
): SpreadsheetImportAnalysis {
  // Trim completely empty rows cleanly while preserving relative header detection
  const grid = rawGrid.filter((r) => Array.isArray(r) && !isRowEmpty(r));

  if (grid.length === 0) {
    const emptyMapping: Record<SystemProductField, number | null> = {
      name: null,
      costPrice: null,
      sellingPrice: null,
      stock: null,
      category: null,
      lowStockThreshold: null,
      isQuickPick: null,
      barcode: null,
    };
    const fieldStatuses: ColumnMatchInfo[] = SYSTEM_PRODUCT_FIELDS.map((spec) => ({
      field: spec.key,
      label: spec.label,
      required: spec.required,
      columnIndex: null,
      sourceHeader: null,
      autoMatched: false,
    }));
    const missingRequiredFields = SYSTEM_PRODUCT_FIELDS.filter((f) => f.required);
    return {
      fileName,
      headerRowIndex: 0,
      rawHeaders: [],
      rawRowCount: 0,
      mapping: emptyMapping,
      fieldStatuses,
      missingRequiredFields,
      wasDisorganizedAndArranged: false,
      disorganizedReasons: [],
      rowErrors: [{ rowNumber: 1, message: 'The uploaded file is empty.' }],
      arrangedProducts: [],
      isValid: false,
    };
  }

  const headerRowIndex = detectHeaderRowIndex(grid);
  const headerRow = grid[headerRowIndex] ?? [];
  const maxColCount = grid.reduce(
    (max, r) => Math.max(max, r.length),
    headerRow.length
  );

  const rawHeaders: string[] = [];
  for (let c = 0; c < maxColCount; c++) {
    const val = String(headerRow[c] ?? '').trim();
    rawHeaders.push(val || `Column ${c + 1}`);
  }

  const autoMapping = detectAutoColumnMapping(rawHeaders);
  const mapping: Record<SystemProductField, number | null> = {
    ...autoMapping,
    ...(manualOverrides ?? {}),
  };

  const fieldStatuses: ColumnMatchInfo[] = SYSTEM_PRODUCT_FIELDS.map((spec) => {
    const colIdx = mapping[spec.key];
    return {
      field: spec.key,
      label: spec.label,
      required: spec.required,
      columnIndex: colIdx,
      sourceHeader: colIdx !== null ? rawHeaders[colIdx] ?? null : null,
      autoMatched: colIdx !== null && autoMapping[spec.key] === colIdx,
    };
  });

  const missingRequiredFields = SYSTEM_PRODUCT_FIELDS.filter(
    (spec) => spec.required && mapping[spec.key] === null
  );

  // Detect whether fields in the uploaded spreadsheet were disorganized and auto-arranged
  const disorganizedReasons: string[] = [];
  if (headerRowIndex > 0) {
    disorganizedReasons.push(
      `Skipped ${headerRowIndex} title/banner ${headerRowIndex === 1 ? 'row' : 'rows'} above headers`
    );
  }

  const requiredColsInSystemOrder = (
    ['name', 'costPrice', 'sellingPrice', 'stock'] as SystemProductField[]
  )
    .map((f) => mapping[f])
    .filter((idx): idx is number => idx !== null);

  let outOfOrder = false;
  for (let i = 1; i < requiredColsInSystemOrder.length; i++) {
    if (requiredColsInSystemOrder[i] < requiredColsInSystemOrder[i - 1]) {
      outOfOrder = true;
      break;
    }
  }
  if (outOfOrder) {
    disorganizedReasons.push('Reordered columns into standard system sequence');
  }

  const renamedCount = fieldStatuses.filter((fs) => {
    if (fs.columnIndex === null || !fs.sourceHeader) return false;
    return normalizeHeader(fs.sourceHeader) !== normalizeHeader(fs.label);
  }).length;
  if (renamedCount > 0) {
    disorganizedReasons.push(
      `Matched ${renamedCount} custom column ${renamedCount === 1 ? 'name' : 'names'} to system fields`
    );
  }

  const dataRows = grid.slice(headerRowIndex + 1);
  const arrangedProducts: ImportedProductSeed[] = [];
  const rowErrors: SpreadsheetRowError[] = [];

  if (missingRequiredFields.length === 0) {
    const seenNames = new Map<string, number>();

    dataRows.forEach((row, idx) => {
      if (!row || isRowEmpty(row)) return;
      const excelRowNum = headerRowIndex + idx + 2;

      const nameVal = String(row[mapping.name!] ?? '').trim();
      const costVal = parseMoneyNumber(row[mapping.costPrice!]);
      const sellVal = parseMoneyNumber(row[mapping.sellingPrice!]);
      const stockVal = parseStockInteger(row[mapping.stock!]);
      const catVal =
        mapping.category !== null
          ? String(row[mapping.category] ?? '').trim() || 'General'
          : 'General';
      const thresholdVal =
        mapping.lowStockThreshold !== null
          ? parseStockInteger(row[mapping.lowStockThreshold])
          : null;
      const quickPickVal =
        mapping.isQuickPick !== null
          ? parseQuickPickFlag(row[mapping.isQuickPick])
          : false;
      const barcodeVal =
        mapping.barcode !== null
          ? String(row[mapping.barcode] ?? '').trim() || undefined
          : undefined;

      if (!nameVal) {
        rowErrors.push({
          rowNumber: excelRowNum,
          message: `Row ${excelRowNum}: Missing product name.`,
        });
        return;
      }
      if (costVal === null || costVal <= 0) {
        rowErrors.push({
          rowNumber: excelRowNum,
          message: `Row ${excelRowNum} (${nameVal}): Invalid or missing buying price.`,
        });
        return;
      }
      if (sellVal === null || sellVal <= 0) {
        rowErrors.push({
          rowNumber: excelRowNum,
          message: `Row ${excelRowNum} (${nameVal}): Invalid or missing selling price.`,
        });
        return;
      }
      if (stockVal === null || stockVal < 0) {
        rowErrors.push({
          rowNumber: excelRowNum,
          message: `Row ${excelRowNum} (${nameVal}): Invalid or negative stock quantity.`,
        });
        return;
      }

      const normName = nameVal.toLowerCase();
      const existingIdx = seenNames.get(normName);
      if (existingIdx !== undefined) {
        // Merge duplicate product rows cleanly by summing opening stock and keeping latest price
        arrangedProducts[existingIdx] = {
          ...arrangedProducts[existingIdx],
          ...(barcodeVal ? { barcode: barcodeVal } : {}),
          costPrice: Math.round(costVal),
          sellingPrice: Math.round(sellVal),
          stock: arrangedProducts[existingIdx].stock + stockVal,
          category: catVal,
          lowStockThreshold:
            thresholdVal !== null && thresholdVal > 0
              ? thresholdVal
              : arrangedProducts[existingIdx].lowStockThreshold,
          isQuickPick: arrangedProducts[existingIdx].isQuickPick || quickPickVal,
        };
        return;
      }

      seenNames.set(normName, arrangedProducts.length);
      arrangedProducts.push({
        name: nameVal,
        category: catVal,
        ...(barcodeVal ? { barcode: barcodeVal } : {}),
        costPrice: Math.round(costVal),
        sellingPrice: Math.round(sellVal),
        stock: stockVal,
        lowStockThreshold:
          thresholdVal !== null && thresholdVal > 0 ? thresholdVal : 10,
        isQuickPick: quickPickVal,
      });
    });

    if (arrangedProducts.length === 0 && rowErrors.length === 0) {
      rowErrors.push({
        rowNumber: headerRowIndex + 2,
        message: 'No product data rows found below the column headers.',
      });
    }
  }

  const isValid =
    missingRequiredFields.length === 0 &&
    arrangedProducts.length > 0 &&
    rowErrors.length === 0;

  return {
    fileName,
    headerRowIndex,
    rawHeaders,
    rawRowCount: dataRows.length,
    mapping,
    fieldStatuses,
    missingRequiredFields,
    wasDisorganizedAndArranged:
      disorganizedReasons.length > 0 && missingRequiredFields.length === 0,
    disorganizedReasons,
    rowErrors,
    arrangedProducts,
    isValid,
  };
}

export async function parseSpreadsheetFile(file: File): Promise<unknown[][]> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = workbook.SheetNames.find((name) => {
    const sheet = workbook.Sheets[name];
    return Boolean(sheet && sheet['!ref']);
  });
  if (!firstSheetName) {
    return [];
  }
  const sheet = workbook.Sheets[firstSheetName];
  return XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: true,
    defval: '',
  });
}

export function downloadProductTemplateXlsx() {
  const sampleRows = [
    [
      'Product Name',
      'Category',
      'Barcode',
      'Buying Price',
      'Selling Price',
      'Stock Quantity',
      'Low Stock Alert',
      'Quick Pick',
    ],
    ['Fresh Sliced Bread (500g)', 'Bakery', '6161101120014', 3200, 4500, 28, 8, 'Yes'],
    ['Whole Fresh Milk (500ml)', 'Dairy', '6161101120021', 2400, 3200, 34, 10, 'Yes'],
    ['Sunseed Cooking Oil (1L)', 'Pantry', '6161101120045', 8500, 10500, 18, 6, 'Yes'],
  ];

  const worksheet = XLSX.utils.aoa_to_sheet(sampleRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Products');
  XLSX.writeFile(workbook, 'pos-products-template.xlsx');
}
