// Port từ bộ cũ utils/evidence-labels.ts — hành vi giữ nguyên
/**
 * Chữ hiển thị ĐÈ LÊN TRANG lúc chụp evidence — badge tên bước, nhãn từng vùng
 * được khoanh, và badge PASS/FAIL. Những chữ này nằm trong ảnh evidence và lọt
 * cả vào video, nên QA/khách đọc trực tiếp: mặc định tiếng Việt.
 *
 * Đổi ngôn ngữ trong .env:  E2E_EVIDENCE_LANG=vi | en | ja
 */

export type EvidenceLang = 'vi' | 'en' | 'ja'

export const DEFAULT_EVIDENCE_LANG: EvidenceLang = 'vi'

type LabelPack = {
  /** Tiền tố số thứ tự bước: "Bước 03". */
  step: string
  pass: string
  fail: string
  /** Danh từ chỉ vùng được khoanh: "vùng 1", "area 1". */
  area: string
  /** Mô tả ảnh chụp cuối case do fixture tự chụp. */
  finalResult: string
}

const PACKS: Record<EvidenceLang, LabelPack> = {
  vi: { step: 'Bước', pass: 'ĐẠT', fail: 'KHÔNG ĐẠT', area: 'vùng', finalResult: 'Kết quả cuối' },
  en: { step: 'Step', pass: 'PASS', fail: 'FAIL', area: 'area', finalResult: 'Final result' },
  ja: { step: 'ステップ', pass: '合格', fail: '不合格', area: '領域', finalResult: '最終結果' }
}

/** Giá trị lạ trong .env thì quay về mặc định, không làm hỏng lần chạy. */
export function evidenceLang(): EvidenceLang {
  const value = process.env.E2E_EVIDENCE_LANG?.trim().toLowerCase()
  return value && value in PACKS ? (value as EvidenceLang) : DEFAULT_EVIDENCE_LANG
}

export function evidenceLabels(): LabelPack {
  return PACKS[evidenceLang()]
}

/**
 * Chữ trên badge góc màn hình: "Bước 03 · ĐẠT — mo-man-login".
 * `status` rỗng khi đây chỉ là ảnh của một bước bình thường.
 */
export function stepBadgeText(
  stepNumber: string,
  name: string,
  status?: 'PASS' | 'FAIL'
): string {
  const labels = evidenceLabels()
  const statusText = status === 'PASS' ? labels.pass : status === 'FAIL' ? labels.fail : ''
  const prefix = `${labels.step} ${stepNumber}${statusText ? ` · ${statusText}` : ''}`
  return `${prefix} — ${name}`
}
