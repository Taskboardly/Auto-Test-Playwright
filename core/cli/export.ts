/**
 * CLI xuất evidence gửi khách:  npm run export -- --project <p> [--run <run-id>] [--out <thư mục>] [--menu]
 *
 * - Không có --run  → lấy run mới nhất của dự án.
 * - --menu (hoặc không có --project khi chạy trong terminal) → chọn dự án/run bằng menu.
 * - In đường dẫn file zip khi xong; lỗi → in tiếng Việt, exit 1.
 */
import path from 'node:path'
import prompts from 'prompts'
import { exportRun, latestRun, listProjects, listRuns } from '../export/export'

type Args = { project?: string; run?: string; out?: string; menu: boolean; help: boolean }

/** Đọc `--key value` và `--key=value`; cờ không giá trị = true. */
function parseArgs(argv: string[]): Args {
  const args: Args = { menu: false, help: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (!arg.startsWith('--')) {
      continue
    }
    const eq = arg.indexOf('=')
    const key = eq >= 0 ? arg.slice(2, eq) : arg.slice(2)
    const inlineValue = eq >= 0 ? arg.slice(eq + 1) : undefined
    const next = () => inlineValue ?? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[(i += 1)] : '')
    switch (key) {
      case 'project': args.project = next(); break
      case 'run': args.run = next(); break
      case 'out': args.out = next(); break
      case 'menu': args.menu = true; break
      case 'help': case 'h': args.help = true; break
      default: console.warn(`⚠️ Bỏ qua tham số không biết: ${arg}`)
    }
  }
  return args
}

function usage(): string {
  return [
    'Cách dùng: npm run export -- --project <tên dự án> [--run <run-id>] [--out <thư mục>] [--menu]',
    '  --project   tên thư mục trong projects/ (bắt buộc nếu không dùng --menu)',
    '  --run       run-id trong evidence/<dự án>/; bỏ trống = run mới nhất',
    '  --out       thư mục ghi zip (mặc định exports/)',
    '  --menu      chọn dự án + run bằng menu',
    `Dự án có sẵn: ${listProjects().join(', ') || '(chưa có)'}`
  ].join('\n')
}

/** Menu chọn dự án → run (thư viện prompts). Ctrl+C → null. */
async function pickByMenu(preset: Args): Promise<{ project: string; run: string } | null> {
  const projects = listProjects()
  if (!projects.length) {
    throw new Error('Chưa có dự án nào (projects/*, evidence/*). Chạy test trước rồi mới xuất.')
  }
  let cancelled = false
  const onCancel = () => { cancelled = true; return false }

  const { project } = await prompts(
    {
      type: 'select',
      name: 'project',
      message: 'Chọn dự án',
      choices: projects.map((name) => ({ title: name, value: name })),
      initial: Math.max(0, projects.indexOf(preset.project ?? ''))
    },
    { onCancel }
  )
  if (cancelled) {
    return null
  }

  const runs = listRuns(project)
  if (!runs.length) {
    throw new Error(`Dự án "${project}" chưa có run nào để xuất.`)
  }
  const { run } = await prompts(
    {
      type: 'select',
      name: 'run',
      message: 'Chọn run',
      choices: runs.map((name, index) => ({ title: index === 0 ? `${name}  (mới nhất)` : name, value: name })),
      initial: Math.max(0, runs.indexOf(preset.run ?? ''))
    },
    { onCancel }
  )
  return cancelled ? null : { project, run }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    console.log(usage())
    return
  }

  let project = args.project
  let run = args.run
  const useMenu = args.menu || (!project && Boolean(process.stdin.isTTY))
  if (useMenu) {
    const picked = await pickByMenu(args)
    if (!picked) {
      console.log('Đã huỷ.')
      return
    }
    project = picked.project
    run = picked.run
  }
  if (!project) {
    throw new Error(`Thiếu --project.\n${usage()}`)
  }
  if (!run) {
    const latest = latestRun(project)
    if (!latest) {
      throw new Error(`Dự án "${project}" chưa có run nào để xuất. Dự án có sẵn: ${listProjects().join(', ') || '(chưa có)'}`)
    }
    run = latest
    console.log(`ℹ️ Không có --run → lấy run mới nhất: ${run}`)
  }

  console.log(`📦 Đang xuất dự án "${project}", run "${run}"…`)
  const zipPath = await exportRun({ project, runId: run, outDir: args.out })
  console.log(`✅ Đã xuất: ${path.relative(process.cwd(), zipPath) || zipPath}`)
  console.log(`   Đường dẫn đầy đủ: ${zipPath}`)
}

main().catch((error: unknown) => {
  console.error(`❌ ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
