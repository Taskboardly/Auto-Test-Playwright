/**
 * Đọc file Excel (.xlsx) thành bảng thô: mỗi sheet = header + các dòng chuỗi.
 * Không biết gì về cột "Mã case"/"Keyword" — phần đó ở loaders/index.ts.
 * Chỉ có bản async (exceljs không đọc đồng bộ).
 */
import { readExcel } from '../../utils/file-utils'
import type { Table } from './index'

/** Đọc mọi sheet của file .xlsx. Sheet trống → header rỗng, rows rỗng. */
export async function readXlsxTables(file: string): Promise<Table[]> {
  let sheets
  try {
    sheets = (await readExcel({ filePath: file })).content
  } catch (error) {
    throw new Error(
      `Không đọc được file Excel (file đang mở trong Excel? hoặc không phải .xlsx): ` +
        (error instanceof Error ? error.message : String(error))
    )
  }

  return sheets.map((sheet) => {
    const table: Table = { name: sheet.name, headerRow: 0, header: [], rows: [] }
    for (let index = 0; index < sheet.rows.length; index += 1) {
      const cells = (sheet.rows[index] ?? []).map((cell) => (cell ?? '').trim())
      const rowNumber = index + 1 // số dòng như trong Excel (1-based)
      if (cells.every((cell) => cell === '')) {
        continue
      }
      if (!table.headerRow) {
        table.headerRow = rowNumber
        table.header = cells
        continue
      }
      table.rows.push({ row: rowNumber, cells })
    }
    return table
  })
}
