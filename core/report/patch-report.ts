// Thay kết quả một số case trong report đã có bằng kết quả của một lượt chạy lại.
import fs from 'node:fs'
import path from 'node:path'
import { buildReportData } from './report-data'
import type { ReportData, ReportTest } from './report-data'
import { writeReportPage } from './report-ui'

/**
 * Dùng khi chỉ chạy lại vài case (vd case FAIL/SKIP) và muốn cập nhật vào report tổng hợp
 * thay vì dựng lại cả report:
 *
 *   npx tsx core/report/patch-report.ts <thư mục report đích> <thư mục report lượt chạy lại> [MÃ_CASE ...]
 *
 * - Không ghi mã case: lấy mọi case (khác setup) có trong report lượt chạy lại.
 * - Mọi mục của các mã đó trong report đích (mọi viewport/role) được thay bằng mục mới, giữ vị trí cũ.
 * - File đính kèm (ảnh, video) được chép từ data/ của lượt chạy lại sang data/ của report đích.
 * - Số liệu tổng (pass/fail/skip) được tính lại; index.html cũ được giữ bản sao
 *   `index.truoc-cap-nhat-<thời điểm>.html` cùng thư mục.
 */

function readReportData(dir: string): ReportData {
  const file = path.join(dir, 'index.html')
  const html = fs.readFileSync(file, 'utf8')
  const marker = 'window.__REPORT_DATA = '
  const start = html.indexOf(marker)
  if (start < 0) {
    throw new Error(`${file} không có window.__REPORT_DATA (chạy npm run report:rebuild cho report này trước)`)
  }
  // JSON nhúng đã escape mọi "<" nên "</script>" đầu tiên là điểm kết thúc.
  const end = html.indexOf('</script>', start)
  return JSON.parse(html.slice(start + marker.length, end)) as ReportData
}

/** `--causes <file.json>`: { "MÃ_CASE": "nguyên nhân" } — ghi lên đầu thông báo lỗi của case FAIL. */
function takeCauses(args: string[]): { rest: string[]; causes: Record<string, string> } {
  const at = args.indexOf('--causes')
  if (at < 0) return { rest: args, causes: {} }
  const file = args[at + 1]
  if (!file) throw new Error('--causes cần đường dẫn file JSON')
  const causes = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')) as Record<string, string>
  return { rest: [...args.slice(0, at), ...args.slice(at + 2)], causes }
}

function main(): void {
  const { rest, causes } = takeCauses(process.argv.slice(2))
  const [targetArg, sourceArg, ...codeArgs] = rest
  if (!targetArg || !sourceArg) {
    console.error('Cách dùng: npx tsx core/report/patch-report.ts <report đích> <report chạy lại> [MÃ_CASE ...]')
    process.exit(2)
  }
  const targetDir = path.resolve(targetArg)
  const sourceDir = path.resolve(sourceArg)
  const target = readReportData(targetDir)
  const source = readReportData(sourceDir)

  const codes = new Set(codeArgs.length ? codeArgs : source.tests.map((t) => t.code).filter(Boolean))
  const fresh = new Map<string, ReportTest[]>()
  for (const test of source.tests) {
    if (!test.code || !codes.has(test.code)) continue
    fresh.set(test.code, [...(fresh.get(test.code) ?? []), test])
  }
  const missing = [...codes].filter((code) => !fresh.has(code))
  if (missing.length) {
    throw new Error(`Report chạy lại không có case: ${missing.join(', ')}`)
  }

  // Thay tại chỗ: gặp mục đầu tiên của một mã thì chèn toàn bộ mục mới, bỏ các mục cũ còn lại.
  const placed = new Set<string>()
  const tests: ReportTest[] = []
  for (const test of target.tests) {
    if (!fresh.has(test.code)) {
      tests.push(test)
      continue
    }
    if (!placed.has(test.code)) {
      tests.push(...fresh.get(test.code)!)
      placed.add(test.code)
    }
  }
  for (const [code, list] of fresh) {
    if (!placed.has(code)) tests.push(...list)
  }

  // Ghi nguyên nhân (do app / do testcase / do dữ liệu / do môi trường) lên đầu thông báo lỗi
  let annotated = 0
  for (const list of fresh.values()) {
    for (const test of list) {
      const cause = causes[test.code]
      if (!cause || !test.error) continue
      const prefix = `Nguyên nhân: ${cause}\n\n`
      test.error = { ...test.error, message: prefix + test.error.message, full: prefix + test.error.full }
      annotated += 1
    }
  }

  // Chép file đính kèm của các mục mới
  let copied = 0
  for (const list of fresh.values()) {
    for (const test of list) {
      for (const attachment of test.attachments) {
        if (!attachment.path) continue
        const from = path.join(sourceDir, attachment.path)
        const to = path.join(targetDir, attachment.path)
        if (!fs.existsSync(from) || fs.existsSync(to)) continue
        fs.mkdirSync(path.dirname(to), { recursive: true })
        fs.copyFileSync(from, to)
        copied += 1
      }
    }
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  fs.copyFileSync(path.join(targetDir, 'index.html'), path.join(targetDir, `index.truoc-cap-nhat-${stamp}.html`))

  const data = buildReportData({
    runId: target.meta.runId,
    startTime: target.meta.startTime,
    duration: target.meta.duration,
    workers: target.meta.workers,
    projects: [...new Set([...target.meta.projects, ...source.meta.projects])],
    tests
  })
  writeReportPage(targetDir, data)

  const before = target.stats
  const after = data.stats
  console.log(`Đã thay ${codes.size} case, ghi nguyên nhân cho ${annotated} mục, chép ${copied} file đính kèm.`)
  console.log(
    `Trước: ${before.total} mục, ${before.expected} pass, ${before.unexpected} fail, ${before.skipped} skip` +
      ` → Sau: ${after.total} mục, ${after.expected} pass, ${after.unexpected} fail, ${after.skipped} skip`
  )
}

main()
