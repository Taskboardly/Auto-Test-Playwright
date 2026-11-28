/**
 * `npm run list -- --project <tên> [--env <tên>]`
 * In danh sách case của dự án: ID | màn | tên | role | viewports | zooms | tags | bỏ qua.
 * Không chạy test. (Tương đương `npm run test -- --project <tên> --list`.)
 */
import { CliError, fail, listProjects, parseArgs, printProjectCases } from './common'

export async function main(argv: readonly string[]): Promise<void> {
  const flags = parseArgs(argv)
  if (flags.help) {
    console.log(`Cách dùng: npm run list -- --project <tên> [--env <tên>]
  --project <tên>   Dự án = thư mục projects/<tên> (bỏ qua được nếu chỉ có 1 dự án)
  --env <tên>       Env file để biết role nào bị loại vì thiếu biến (mặc định: file đầu tiên trong env/)`)
    return
  }
  let project = flags.project
  if (!project) {
    const projects = await listProjects()
    if (projects.length === 1) project = projects[0]
    else fail(`Cần --project <tên>. Dự án hiện có: ${projects.join(', ') || '(chưa có — copy projects/_template)'}.`)
  }
  await printProjectCases(project, flags.env)
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    if (error instanceof CliError) {
      console.error(`❌ ${error.message}`)
      process.exit(1)
    }
    console.error(error)
    process.exit(1)
  })
}
