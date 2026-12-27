import { parse } from 'papaparse';

export interface ParsedCsv {
  headers: string[];
  rows: Record<string, string>[];
}

export function parseCsv(text: string): ParsedCsv {
  const clean = text.replace(/^\uFEFF/, '');
  const result = parse<Record<string, string>>(clean, { header: true, skipEmptyLines: 'greedy' });
  return { headers: [...(result.meta.fields ?? [])], rows: result.data };
}
