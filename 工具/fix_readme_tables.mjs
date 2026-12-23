/**
 * 修复各章 README 里「小节速览表」后面那张缺表头的明细表。
 *
 * 背景：多数章的 README 结构是
 *     | 节 | 标题 | 课时 |
 *     |---|---|---|
 *     | 12.1 | … | 0.5 |
 *     | **合计** | … | … |
 *     | 12.2 | 标题(带链接) | 本节要点 | 0.5 |   ← 这段没有表头
 *     | 12.3 | … |
 * 第二张表没有自己的表头与分隔行，markdown 会把它并进第一张表，
 * 结果渲染成「4 列数据配 3 列表头」的错位表格。
 *
 * 本脚本扫整张表，找出「列数比表头多」的行段，在它前面补上表头与分隔行。
 */
import fs from 'fs'
import path from 'path'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')
const BOOK = path.join(ROOT, '教材')

/** 明细表的列名（全书统一：节 / 标题 / 本节要点 / 课时） */
const DETAIL_HEADER = ['节', '标题', '本节要点', '课时']

const cellCount = (l) => l.replace(/\\\|/g, ' ').split('|').length - 2
const isSep = (l) => /^\|[\s\-:|]+\|?\s*$/.test(l.trim()) && l.includes('-')

function buildHeader(cols) {
  const names = cols === 4 ? DETAIL_HEADER : Array.from({ length: cols }, (_, i) => `列 ${i + 1}`)
  return [`| ${names.join(' | ')} |`, `|${names.map(() => '---').join('|')}|`]
}

let fixedFiles = 0
let inserted = 0

for (const dir of fs.readdirSync(BOOK)) {
  const file = path.join(BOOK, dir, 'README.md')
  if (!fs.existsSync(file)) continue

  const lines = fs.readFileSync(file, 'utf-8').split('\n')

  // ── 先清掉上次运行可能插入过的表头（保证脚本幂等）──
  const HEADER_LINE = `| ${DETAIL_HEADER.join(' | ')} |`
  const HEADER_SEP = `|${DETAIL_HEADER.map(() => '---').join('|')}|`
  const cleaned = []
  for (let k = 0; k < lines.length; k++) {
    if (lines[k].trim() === HEADER_LINE && (lines[k + 1] || '').trim() === HEADER_SEP) {
      k++                    // 跳过分隔行
      if (cleaned.length && cleaned[cleaned.length - 1].trim() === '') cleaned.pop()  // 连带空行
      continue
    }
    cleaned.push(lines[k])
  }

  const out = []
  let changed = false

  for (let i = 0; i < cleaned.length; i++) {
    const line = cleaned[i]

    // 只在「表头 + 分隔行」处处理
    if (!line.trim().startsWith('|') || !isSep(cleaned[i + 1] || '')) {
      out.push(line)
      continue
    }

    const headerCols = cellCount(line)
    out.push(line, cleaned[i + 1])
    i++

    // 收集这张表的数据行
    const data = []
    while (i + 1 < cleaned.length && cleaned[i + 1].trim().startsWith('|')) {
      i++
      data.push({ idx: i, text: cleaned[i], sep: isSep(cleaned[i]) })
    }

    // 找出「列数多于表头」的连续行段
    let j = 0
    while (j < data.length) {
      if (data[j].sep || cellCount(data[j].text) <= headerCols) { j++; continue }

      // 收集这段
      const run = []
      while (j < data.length && !data[j].sep && cellCount(data[j].text) > headerCols) {
        run.push(data[j]); j++
      }
      const cols = cellCount(run[0].text)
      out.push('', ...buildHeader(cols))
      out.push(...run.map((r) => r.text))
      changed = true
      inserted++
    }
  }

  if (changed) {
    fs.writeFileSync(file, out.join('\n'))
    fixedFiles++
    console.log(`  ✅ ${dir}/README.md —— 补了表头`)
  }
}

console.log(`\n共修复 ${fixedFiles} 个文件，插入 ${inserted} 处表头`)
