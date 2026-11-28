// Port từ bộ cũ utils/file-utils.ts — hành vi giữ nguyên
/*
 * Adapted from @seontechnologies/playwright-utils@4.4.0 file-utils
 * (Apache-2.0), via the pip-playwright template.
 *
 * Local changes:
 * - Keep download, ZIP, and PDF helpers.
 * - Add readExcel (exceljs) để kiểm tra file .xlsx mà hệ thống xuất ra.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import AdmZip from 'adm-zip'
import ExcelJS from 'exceljs'
import type { Page } from '@playwright/test'

const pdfParse: (buffer: Buffer) => Promise<{
  text: string
  numpages?: number
  info?: Record<string, unknown>
  metadata?: Record<string, unknown>
}> = require('pdf-parse')

export type SupportedFileType = 'pdf' | 'zip' | 'xlsx'

export type FileReadResult<T> = {
  filePath: string
  fileName: string
  extension: SupportedFileType
  content: T
}

export type PDFReadOptions = {
  filePath?: string
  content?: Buffer
  fileName?: string
}

export type PDFReadResult = FileReadResult<string> & {
  pagesCount: number
  info: Record<string, unknown>
  metadata: Record<string, unknown>
}

export type ZIPReadResult = FileReadResult<{
  entries: string[]
  extractedFiles?: Record<string, Buffer>
}>

export type ExcelSheet = {
  name: string
  /** rows[r][c], 0-based, values already converted to trimmed strings. */
  rows: string[][]
}

export type ExcelReadResult = FileReadResult<ExcelSheet[]>

export class PDFError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PDFError'
  }
}

export class ZipError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ZipError'
  }
}

export class ExcelError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ExcelError'
  }
}

/**
 * Clicks/triggers a download and saves it under downloadDir.
 * Returns the saved file path.
 */
export async function handleDownload(options: {
  page: Page
  downloadDir: string
  trigger: () => Promise<void>
  fileName?: string
  timeout?: number
}): Promise<string> {
  const { page, downloadDir, trigger, fileName, timeout = 60_000 } = options
  await fs.mkdir(downloadDir, { recursive: true })

  const downloadPromise = page.waitForEvent('download', { timeout })
  await trigger()
  const download = await downloadPromise

  const failure = await download.failure()
  if (failure) {
    throw new Error(`Download failed: ${failure}`)
  }

  const finalFileName = fileName || download.suggestedFilename()
  if (!finalFileName) {
    throw new Error('Download failed: no filename was suggested and no explicit fileName was provided.')
  }

  const extension = path.extname(finalFileName)
  const basename = path.basename(finalFileName, extension)
  const downloadPath = path.join(downloadDir, `${basename}-${Date.now()}${extension}`)

  await download.saveAs(downloadPath)
  await waitForFile(downloadPath, timeout)

  return downloadPath
}

async function waitForFile(filePath: string, timeout: number): Promise<void> {
  const startedAt = Date.now()
  let lastError: unknown

  while (Date.now() - startedAt < timeout) {
    try {
      await fs.access(filePath)
      return
    } catch (error) {
      lastError = error
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
  }

  throw new Error(`Timed out waiting for file to exist at ${filePath}: ${String(lastError)}`)
}

export async function readZIP(options: {
  filePath: string
  fileToExtract?: string
}): Promise<ZIPReadResult> {
  const { filePath, fileToExtract } = options
  await validateFileExists(filePath)

  try {
    const zip = new AdmZip(filePath)
    const entries = zip.getEntries()
    const entryNames = entries.map((entry) => entry.entryName)
    const extractedFiles = fileToExtract
      ? { extractedFiles: extractFileFromEntries(entries, fileToExtract, entryNames) }
      : {}

    return {
      filePath,
      fileName: path.basename(filePath),
      extension: 'zip',
      content: {
        entries: entryNames,
        ...extractedFiles
      }
    }
  } catch (error) {
    if (error instanceof ZipError) {
      throw error
    }

    throw new ZipError(`Error reading ZIP file: ${error instanceof Error ? error.message : String(error)}`)
  }
}

async function validateFileExists(filePath: string): Promise<void> {
  try {
    await fs.access(filePath)
  } catch (error) {
    throw new ZipError(`ZIP file not found at ${filePath}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function extractFileFromEntries(
  entries: AdmZip.IZipEntry[],
  fileToExtract: string,
  entryNames: string[]
): Record<string, Buffer> {
  if (!entryNames.includes(fileToExtract)) {
    throw new ZipError(`File not found in ZIP archive: ${fileToExtract}`)
  }

  const entry = entries.find((candidate) => candidate.entryName === fileToExtract)
  return entry ? { [fileToExtract]: entry.getData() } : {}
}

export async function readPDF(options: PDFReadOptions): Promise<PDFReadResult> {
  if (!options.filePath && !options.content) {
    throw new PDFError('Either filePath or content is required to read a PDF.')
  }

  try {
    const buffer = options.content || await fs.readFile(options.filePath as string)
    const parsed = await pdfParse(buffer)
    const fileName = options.fileName || (options.filePath ? path.basename(options.filePath) : 'buffer.pdf')

    return {
      filePath: options.filePath || '',
      fileName,
      extension: 'pdf',
      content: parsed.text || '',
      pagesCount: parsed.numpages || 0,
      info: {
        ...(parsed.info || {}),
        textExtractionSuccess: Boolean(parsed.text?.trim()),
        extractionMethod: 'pdf-parse'
      },
      metadata: parsed.metadata || {}
    }
  } catch (error) {
    throw new PDFError(`Failed to read PDF file: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function cellToString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) {
    return ''
  }
  if (value instanceof Date) {
    return value.toISOString()
  }
  if (typeof value === 'object') {
    if ('richText' in value) {
      return value.richText.map((part) => part.text).join('')
    }
    if ('text' in value && typeof value.text === 'string') {
      return value.text
    }
    if ('result' in value) {
      return cellToString(value.result as ExcelJS.CellValue)
    }
    return String(value)
  }
  return String(value).trim()
}

/**
 * Reads every sheet of an .xlsx export into string matrices —
 * dùng để kiểm tra file Excel mà hệ thống xuất ra (báo cáo, log, ...).
 */
export async function readExcel(options: { filePath: string }): Promise<ExcelReadResult> {
  const { filePath } = options

  try {
    await fs.access(filePath)
  } catch (error) {
    throw new ExcelError(`Excel file not found at ${filePath}: ${error instanceof Error ? error.message : String(error)}`)
  }

  try {
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.readFile(filePath)

    const sheets: ExcelSheet[] = workbook.worksheets.map((worksheet) => {
      const rows: string[][] = []
      worksheet.eachRow({ includeEmpty: true }, (row, rowNumber) => {
        const cells: string[] = []
        const cellCount = row.cellCount
        for (let column = 1; column <= cellCount; column += 1) {
          cells.push(cellToString(row.getCell(column).value))
        }
        rows[rowNumber - 1] = cells
      })
      return { name: worksheet.name, rows }
    })

    return {
      filePath,
      fileName: path.basename(filePath),
      extension: 'xlsx',
      content: sheets
    }
  } catch (error) {
    throw new ExcelError(`Failed to read Excel file: ${error instanceof Error ? error.message : String(error)}`)
  }
}
