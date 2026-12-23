/**
 * 交叉引用语义核对：把「回顾/详见/见 X.Y」与其目标小节的实际标题并排列出。
 *
 * 读者视角通读发现大量引用**指向存在但内容不对**——
 * 比如正文写「回顾 5.8 的更新姿势」，但 5.8 其实是「本章小测」。
 * 这类问题靠正则查不出来（目标存在），得把两边摆在一起看。
 *
 * 用法：
 *   node 工具/check_xrefs.mjs --semantic            列出全部带动词的引用
 *   node 工具/check_xrefs.mjs --semantic 05.4       只看目标在 5.4 的
 *   node 工具/check_xrefs.mjs --semantic --src 07    只看出自第 7 章的
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(new URL(import.meta.url).pathname)
const BOOK = path.join(__dirname, '..', '教材')

const args = process.argv.slice(2)
const semantic = args.includes('--semantic')
const srcFilter = args.includes('--src') ? args[args.indexOf('--src') + 1] : null
const tgtFilter = args.includes('--semantic') && args[args.indexOf('--semantic') + 1] && !args[args.indexOf('--semantic') + 1].startsWith('--')
  ? args[args.indexOf('--semantic') + 1] : null

// ── 建立 小节号 → { file, title, headings[] } ──
const info = new Map()
for (const d of fs.readdirSync(BOOK)) {
  const dir = path.join(BOOK, d)
  if (!fs.statSync(dir).isDirectory()) continue
  for (const s of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!s.isDirectory()) continue
    const md = path.join(dir, s.name, `${s.name}.md`)
    if (!fs.existsSync(md)) continue
    const m = s.name.match(/^(\d+)\.(\d+)/)
    if (!m) continue
    const sec = `${Number(m[1])}.${Number(m[2])}`
    const lines = fs.readFileSync(md, 'utf-8').split('\n')
    const headings = lines
      .filter((l) => /^#{2,3}\s/.test(l))
      .map((l) => l.replace(/^#{2,3}\s/, '').trim())
      .slice(0, 6)
    info.set(sec, { file: path.relative(path.join(__dirname, '..'), md), title: s.name, headings })
  }
}

// ── 抽「带动词的引用」──
const RE = /(?:回顾|详见|参见|见)\s*(\d{1,2})\.(\d{1,2})(?![\d.])/g
const RE_CH = /(?:回顾|详见|参见|见)\s*第\s*(\d{1,2})\s*章/g

function walk(d, o = []) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name)
    if (e.isDirectory()) walk(p, o)
    else if (e.name.endsWith('.md')) o.push(p)
  }
  return o
}

const rows = []
for (const f of walk(BOOK)) {
  const rel = path.relative(path.join(__dirname, '..'), f)
  const lines = fs.readFileSync(f, 'utf-8').split('\n')
  let inFence = false
  lines.forEach((line, i) => {
    if (/^\s*```/.test(line)) { inFence = !inFence; return }
    if (inFence) return
    let m
    RE.lastIndex = 0
    while ((m = RE.exec(line))) {
      const sec = `${Number(m[1])}.${Number(m[2])}`
      const t = info.get(sec)
      rows.push({
        kind: '节', from: rel, line: i + 1, target: sec,
        phrase: m[0].trim(),
        claim: line.trim().replace(/^[-*>|\s]+/, '').slice(0, 80),
        actual: t ? `${t.title}｜${t.headings.join(' / ')}` : '❌ 不存在'
      })
    }
    RE_CH.lastIndex = 0
    while ((m = RE_CH.exec(line))) {
      rows.push({
        kind: '章', from: rel, line: i + 1, target: `第 ${m[1]} 章`,
        phrase: m[0].trim(),
        claim: line.trim().replace(/^[-*>|\s]+/, '').slice(0, 80),
        actual: '（章级引用，需人工核对主题）'
      })
    }
  })
}

const filtered = rows.filter((r) => {
  if (srcFilter && !r.from.includes(`/${srcFilter}.`) && !r.from.includes(`/${srcFilter}-`)) return false
  if (tgtFilter && !r.target.includes(tgtFilter)) return false
  return true
})

console.log(`带动词的交叉引用：${filtered.length} 条（全书 ${rows.length} 条）\n`)
for (const r of filtered) {
  console.log(`── ${r.from}:${r.line}`)
  console.log(`   引用    : 「${r.phrase}」`)
  console.log(`   上下文  : ${r.claim}`)
  console.log(`   目标实际: ${r.actual}`)
  console.log()
}
