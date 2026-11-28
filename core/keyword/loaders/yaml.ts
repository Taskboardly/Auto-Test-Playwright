/**
 * Đọc YAML thành dữ liệu thô kèm số dòng (để báo lỗi "dòng N").
 *  - readYamlCases: file test case (list case, mỗi case có steps)
 *  - readYamlObject: file elements/*.yaml, data/*.yaml (object cấp 1)
 */
import fs from 'node:fs'
import { LineCounter, isMap, isScalar, isSeq, parseDocument } from 'yaml'
import type { Node, YAMLMap, YAMLSeq } from 'yaml'

/** 1 mục (case hoặc step) đọc thô: số dòng + các field như viết trong yaml. */
export type RawItem = { line: number; fields: Record<string, unknown> }
export type RawCaseItem = RawItem & { steps: RawItem[] }

function readDocument(file: string) {
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (error) {
    throw new Error(`Không đọc được file YAML: ${error instanceof Error ? error.message : String(error)}`)
  }
  const lineCounter = new LineCounter()
  const doc = parseDocument(text, { lineCounter, prettyErrors: true })
  if (doc.errors.length) {
    const first = doc.errors[0]
    const pos = first.linePos?.[0]
    const lineText = pos ? (text.split(/\r?\n/)[pos.line - 1] ?? '') : ''
    // Bẫy hay gặp: ${...} trong dạng { } bị YAML hiểu là map lồng → nhắc đặt ngoặc kép.
    const hint = lineText.includes('${')
      ? ' — Giá trị có ${…} viết trong { } phải đặt trong ngoặc kép, vd value: "${data.x}"'
      : lineText.includes(': ') && /:\s.*:\s/.test(lineText)
        ? ' — Chuỗi có dấu ":" phải đặt trong ngoặc kép'
        : ''
    throw new Error(`YAML sai cú pháp${pos ? ` (dòng ${pos.line})` : ''}: ${first.message.split('\n')[0]}${hint}`)
  }
  const lineOf = (node: Node | null | undefined): number =>
    node?.range ? lineCounter.linePos(node.range[0]).line : 0
  return { doc, lineOf }
}

/**
 * File test case YAML: top-level là list case, hoặc object có khoá `cases:`.
 * Mỗi step là object {keyword, target, value, description, capture}
 * hoặc chuỗi rút gọn "keyword | đối tượng | giá trị | mô tả".
 */
export function readYamlCases(file: string): RawCaseItem[] {
  const { doc, lineOf } = readDocument(file)
  let root: unknown = doc.contents
  if (isMap(root)) {
    const inner = (root as YAMLMap).get('cases', true)
    if (inner !== undefined) {
      root = inner
    }
  }
  if (root === null || root === undefined) {
    return []
  }
  if (!isSeq(root)) {
    throw new Error(
      `File test case YAML phải là danh sách case (mỗi case bắt đầu bằng "- id: …") hoặc object có khoá "cases:"` +
        ` (dòng ${lineOf(root as Node)})`
    )
  }

  const cases: RawCaseItem[] = []
  for (const item of (root as YAMLSeq).items) {
    const node = item as Node
    if (!isMap(node)) {
      throw new Error(`Case ở dòng ${lineOf(node)} phải là object (id, screen, name, steps…), không phải chuỗi/số.`)
    }
    const fields = (node as YAMLMap).toJSON() as Record<string, unknown>
    const stepsNode = findKey(node as YAMLMap, ['steps', 'buoc', 'cac buoc'])
    const steps: RawItem[] = []
    if (stepsNode !== undefined && stepsNode !== null) {
      if (!isSeq(stepsNode)) {
        throw new Error(`"steps" của case ở dòng ${lineOf(node)} phải là danh sách (mỗi bước bắt đầu bằng "- ").`)
      }
      for (const stepItem of (stepsNode as YAMLSeq).items) {
        const stepNode = stepItem as Node
        if (isMap(stepNode)) {
          steps.push({ line: lineOf(stepNode), fields: (stepNode as YAMLMap).toJSON() as Record<string, unknown> })
        } else if (isScalar(stepNode) && typeof stepNode.value === 'string') {
          steps.push({ line: lineOf(stepNode), fields: shorthandStep(stepNode.value) })
        } else {
          throw new Error(`Bước ở dòng ${lineOf(stepNode)} phải là object {keyword, target, value} hoặc chuỗi "keyword | đối tượng | giá trị".`)
        }
      }
    }
    // Bỏ khoá steps khỏi fields để phần còn lại chỉ là thông tin case.
    for (const key of Object.keys(fields)) {
      if (['steps', 'buoc', 'cac buoc'].includes(normalizeYamlKey(key))) {
        delete fields[key]
      }
    }
    cases.push({ line: lineOf(node), fields, steps })
  }
  return cases
}

/** "click | login.submit | | Bấm đăng nhập" → {keyword, target, value, description}. */
function shorthandStep(text: string): Record<string, unknown> {
  const parts = text.split('|').map((part) => part.trim())
  return { keyword: parts[0] ?? '', target: parts[1] ?? '', value: parts[2] ?? '', description: parts[3] ?? '' }
}

function normalizeYamlKey(key: string): string {
  return key
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function findKey(map: YAMLMap, names: string[]): unknown {
  for (const pair of map.items) {
    const key = isScalar(pair.key) ? String(pair.key.value) : String(pair.key)
    if (names.includes(normalizeYamlKey(key))) {
      return pair.value
    }
  }
  return undefined
}

/** File YAML dạng object (elements/*.yaml, data/*.yaml). File trống → {}. */
export function readYamlObject(file: string): Record<string, unknown> {
  const { doc, lineOf } = readDocument(file)
  const root = doc.contents
  if (root === null || root === undefined) {
    return {}
  }
  if (!isMap(root)) {
    throw new Error(`File phải là object YAML (khoá: giá trị), không phải danh sách/chuỗi (dòng ${lineOf(root as Node)}).`)
  }
  return (root as YAMLMap).toJSON() as Record<string, unknown>
}
