/**
 * 交叉引用检查：找出指向不存在的小节的引用。
 *
 * 读者视角通读发现大量「回顾 5.8」「详见 9.11」「第 3.7 节」式的指向，
 * 其中一部分指向的小节根本不存在（章节号写错、超出该章实际小节数）。
 * 这类错误对读者伤害很大：按指引去翻找不到内容，会怀疑自己漏读了。
 *
 * 本脚本抽出正文里的「N.M 节 / 回顾 N.M / 见 N.M」引用，
 * 与全书实际小节清单比对，报出指向不存在的那些。
 *
 * 用法：node 工具/check_xrefs.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(new URL(import.meta.url).pathname)
const BOOK = path.join(__dirname, '..', '教材')

// ── 全书实际小节清单 ──
const sections = new Set()          // "3.7"
const chapters = new Set()          // "03"
for (const d of fs.readdirSync(BOOK)) {
  const dir = path.join(BOOK, d)
  if (!fs.statSync(dir).isDirectory()) continue
  chapters.add(d.slice(0, 2))
  for (const s of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!s.isDirectory()) continue
    const m = s.name.match(/^(\d+)\.(\d+)/)
    if (m) sections.add(`${Number(m[1])}.${Number(m[2])}`)
  }
}
const maxSec = new Map()            // 章号 → 该章最大小节号
for (const s of sections) {
  const [c, n] = s.split('.').map(Number)
  maxSec.set(c, Math.max(maxSec.get(c) ?? 0, n))
}
console.log(`全书共 ${sections.size} 个小节，${chapters.size} 章\n`)

// ── 抽取引用 ──
function collectFiles() {
  const files = []
  for (const d of fs.readdirSync(BOOK)) {
    const dir = path.join(BOOK, d)
    if (!fs.statSync(dir).isDirectory()) continue
    for (const s of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!s.isDirectory()) continue
      const md = path.join(dir, s.name, `${s.name}.md`)
      if (fs.existsSync(md)) files.push(md)
    }
  }
  return files
}

// 引用形态（必须带「节」后缀，或带回顾类动词，避免误匹配课时 0.5 / 版本号 20.19）：
//   A. 第 5.8 节 / 5.8 节
//   B. 回顾 5.8 / 详见 5.8 / 见 5.8（动词后可不带「节」）
const RE = /(?:第\s*(\d{1,2})\.(\d{1,2})\s*节)|(?:(?<![\d.])(\d{1,2})\.(\d{1,2})\s*节)|(?:(?:回顾|详见|参见|参见|见)\s*(\d{1,2})\.(\d{1,2})(?![\d.]))/g
// 「第 N 章」引用（排除 "第 3 方" 之类）
const RE_CH = /(?:回顾|详见|参见|见|在|到|从)?\s*第\s*(\d{1,2})\s*章/g

const problems = []
for (const f of collectFiles()) {
  const rel = path.relative(path.join(__dirname, '..'), f)
  const lines = fs.readFileSync(f, 'utf-8').split('\n')
  let inFence = false
  lines.forEach((line, i) => {
    if (/^\s*```/.test(line)) { inFence = !inFence; return }
    if (inFence) return

    // ── 小节引用 ──
    let m
    RE.lastIndex = 0
    while ((m = RE.exec(line))) {
      const a = m[1] ?? m[3] ?? m[5]
      const b = m[2] ?? m[4] ?? m[6]
      if (a === undefined) continue
      const sec = `${Number(a)}.${Number(b)}`
      // 「3.1.2」这类子节号会被截成 3.1 —— 用原始匹配长度排除
      const after = line[m.index + m[0].length]
      if (after === '.' || after === '-') continue
      if (!sections.has(sec)) {
        const ch = Number(a)
        const max = maxSec.get(ch)
        const why = max
          ? `第 ${ch} 章最大小节号是 ${ch}.${max}，不存在 ${sec}`
          : `全书没有第 ${ch} 章`
        problems.push({ file: rel, line: i + 1, kind: '小节不存在', text: m[0].trim(), why })
      }
    }

    // ── 章节引用 ──
    RE_CH.lastIndex = 0
    while ((m = RE_CH.exec(line))) {
      const ch = String(m[1]).padStart(2, '0')
      if (!chapters.has(ch)) {
        problems.push({ file: rel, line: i + 1, kind: '章节不存在', text: m[0].trim(), why: `全书没有第 ${ch} 章` })
      }
    }
  })
}

if (!problems.length) {
  console.log('✅ 所有交叉引用都指向真实存在的小节/章节')
} else {
  console.log(`发现 ${problems.length} 处指向不存在位置的引用：\n`)
  const byFile = new Map()
  for (const p of problems) {
    if (!byFile.has(p.file)) byFile.set(p.file, [])
    byFile.get(p.file).push(p)
  }
  for (const [file, list] of byFile) {
    console.log(`❌ ${file}`)
    for (const p of list) console.log(`   第 ${p.line} 行  「${p.text}」 → ${p.why}`)
    console.log()
  }
  console.log('注：这些是**结构性**错误（指向不存在的位置）。')
  console.log('    还有一类是「指向存在但内容不对」的（如称第 9 章讲路由，实际在第 8 章），')
  console.log('    需人工核对——见 审读报告-读者视角.md。')
}
