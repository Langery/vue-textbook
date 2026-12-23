/**
 * sync_fig_status.mjs — 同步各章 README 的配图表状态。
 *
 * 背景：配图画完后，README 里的「本章配图」表格还写着「待做」，
 * 读者一看以为缺图。表格状态必须跟实际文件 + 正文引用保持一致。
 *
 * 只处理「图号 | 主题 | 状态」这种表格（第 3 列是"已完成/待做"）。
 * 第 1 章那种「图号 | 主题 | 位置(链接)」格式的表不动 —— 它没有状态列。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const BOOK = path.join(ROOT, '教材')
const IMG = path.join(ROOT, '配图')

/** 收集全书正文对图的引用：图号 → 引用它的小节名 */
function collectRefs() {
  const refs = new Map()
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.name.endsWith('.md')) {
        const md = fs.readFileSync(p, 'utf-8')
        const sec = path.basename(p, '.md')
        for (const m of md.matchAll(/配图\/[^)"\s]*\/图(\d+-\d+)\.svg/g)) {
          const id = m[1]
          if (!refs.has(id)) refs.set(id, new Set())
          refs.get(id).add(sec)
        }
      }
    }
  }
  walk(BOOK)
  return refs
}

const refs = collectRefs()
let changed = 0
let skipped = 0

for (const chDir of fs.readdirSync(BOOK)) {
  const chPath = path.join(BOOK, chDir)
  if (!fs.statSync(chPath).isDirectory()) continue
  const readme = path.join(chPath, 'README.md')
  if (!fs.existsSync(readme)) continue

  const lines = fs.readFileSync(readme, 'utf-8').split('\n')

  const headIdx = lines.findIndex((l) => /^##\s*📚\s*本章配图/.test(l))
  if (headIdx < 0) continue

  // 找表头行
  let tableStart = -1
  for (let i = headIdx; i < Math.min(headIdx + 20, lines.length); i++) {
    if (/^\|\s*图号\s*\|/.test(lines[i])) { tableStart = i; break }
  }
  if (tableStart < 0) continue

  // 表头第三列必须是「状态」，否则这张表没有状态列，不动它
  const headerCols = lines[tableStart].split('|').map((c) => c.trim()).filter(Boolean)
  if (!headerCols.includes('状态')) { skipped++; continue }

  // 定位表格结束行
  let tableEnd = tableStart + 1
  while (tableEnd < lines.length && lines[tableEnd].trim().startsWith('|')) tableEnd++

  let done = 0
  let total = 0
  let modified = false
  const out = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    if (i === tableStart) {
      out.push('| 图号 | 主题 | 状态 | 正文引用 |')
      continue
    }

    if (i > tableStart && i < tableEnd) {
      // 分隔行：独立判断，别和数据行混在一起
      // ⚠️ 之前把「不是数据行」一律当分隔行处理，结果第 12 章那种
      //    `| 图12-2 | 主题 | ✅ 已完成 | 12.2 |` 格式的表，
      //    每一行都被替换成分隔行——跑一次就把整张配图表清空了。
      if (/^\|[\s\-:|]+\|/.test(line)) {
        out.push('|---|---|---|---|')
        continue
      }

      // 数据行：首列可能是 `12-2` 也可能是 `图12-2`；状态可能带 ✅ 前缀
      const row = line.match(/^\|\s*((?:图)?\d+-\d+)\s*\|(.*?)\|\s*(?:✅\s*)?(已完成|待做)\s*\|(?:\s*([^|]*?)\s*\|)?\s*$/)
      if (!row) { out.push(line); continue }

      const id = row[1].replace(/^图/, '')      // 归一化成 "12-2"
      const idCell = row[1]                    // 首列原样保留（12-2 或 图12-2）
      const topic = row[2].trim()
      const file = path.join(IMG, chDir, `图${id}.svg`)
      const exists = fs.existsSync(file)
      const status = exists ? '已完成' : '待做'
      if (exists) done++
      total++

      const hit = refs.get(id)
      let refCell
      if (!hit) refCell = exists ? '⚠️ 未被引用' : '—'
      else {
        const list = [...hit].map((s) => s.split('-')[0])
        refCell = list.length > 2 ? `${list.slice(0, 2).join('、')} 等 ${list.length} 处` : list.join('、')
      }

      const newLine = `| ${idCell} | ${topic} | ${status} | ${refCell} |`
      if (newLine !== line) modified = true
      out.push(newLine)
      continue
    }

    out.push(line)
  }

  // 更新标题里的统计
  {
    const head = out[headIdx]
    const newHead = head.replace(/（规划 \d+ 张 \/ 已完成 \d+ 张）/,
      `（规划 ${total} 张 / 已完成 ${done} 张）`)
    if (newHead !== head) { out[headIdx] = newHead; modified = true }
  }

  if (modified) {
    // ⚠️ 写盘前的守恒检查：表格的数据行数必须与原文一致。
    //    之前这个脚本会把不认识的行当成分隔行替换掉，导致整张表被清空——
    //    现在宁可什么都不改，也不能把读者的数据写没了。
    const dataRows = (arr) => {
      let n = 0
      let inTable = false
      for (const l of arr) {
        if (/^\|\s*图号\s*\|/.test(l)) { inTable = true; continue }
        if (!inTable) continue
        if (!l.trim().startsWith('|')) { inTable = false; continue }
        if (/^\|[\s\-:|]+\|/.test(l)) continue      // 分隔行
        n++
      }
      return n
    }
    const before = dataRows(lines)
    const after = dataRows(out)
    if (after !== before) {
      console.log(`  ⚠️  ${chDir}/README.md —— 数据行数 ${before} → ${after}，已跳过（不写入）`)
      skipped++
      continue
    }

    fs.writeFileSync(readme, out.join('\n'))
    changed++
    console.log(`  ✅ ${chDir}/README.md —— 共 ${total} 张，已完成 ${done} 张`)
  }
}

console.log(`\n同步 ${changed} 个章 README，跳过 ${skipped} 个（无状态列）`)
