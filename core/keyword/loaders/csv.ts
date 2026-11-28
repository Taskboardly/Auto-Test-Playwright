/**
 * Đọc file CSV thành bảng thô (header + dòng). Hỗ trợ BOM, CRLF, ô có ngoặc kép
 * chứa dấu phẩy/xuống dòng; tự đoán dấu phân cách (, ; hoặc tab) theo dòng header.
 */
import fs from 'node:fs'
import type { Table } from './index'

export type CsvRecord = { line: number; cells: string[] }

/** Tách nội dung CSV thành các bản ghi; `line` = số dòng bắt đầu bản ghi (1-based). */
export function parseCsv(text: string, delimiter?: string): CsvRecord[] {
  const source = text.replace(/^﻿/, '')
  const sep = delimiter ?? detectDelimiter(source)
  const records: CsvRecord[] = []
  let cells: string[] = []
  let current = ''
  let inQuotes = false
  let line = 1
  let recordLine = 1
  let hasContent = false

  const pushCell = () => {
    cells.push(current)
    current = ''
  }
  const pushRecord = () => {
    pushCell()
    records.push({ line: recordLine, cells })
    cells = []
    hasContent = false
  }

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i]
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          current += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        if (ch === '\n') {
          line += 1
        }
        current += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
      hasContent = true
    } else if (ch === sep) {
      pushCell()
      hasContent = true
    } else if (ch === '\r') {
      // bỏ qua, xử lý ở '\n'
    } else if (ch === '\n') {
      if (hasContent || current !== '') {
        pushRecord()
      }
      line += 1
      recordLine = line
    } else {
      current += ch
      hasContent = true
    }
  }
  if (hasContent || current !== '') {
    pushRecord()
  }
  return records
}

function detectDelimiter(source: string): string {
  const firstLine = source.split(/\r?\n/, 1)[0] ?? ''
  const candidates = [',', ';', '\t']
  let best = ','
  let bestCount = -1
  for (const candidate of candidates) {
    const count = firstLine.split(candidate).length - 1
    if (count > bestCount) {
      best = candidate
      bestCount = count
    }
  }
  return best
}

/** Đọc file CSV thành bảng: dòng đầu không trống = header. */
export function readCsvTable(file: string, name: string): Table {
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (error) {
    throw new Error(`Không đọc được file CSV: ${error instanceof Error ? error.message : String(error)}`)
  }
  const table: Table = { name, headerRow: 0, header: [], rows: [] }
  for (const record of parseCsv(text)) {
    const cells = record.cells.map((cell) => cell.trim())
    if (cells.every((cell) => cell === '')) {
      continue
    }
    if (!table.headerRow) {
      table.headerRow = record.line
      table.header = cells
      continue
    }
    table.rows.push({ row: record.line, cells })
  }
  return table
}
