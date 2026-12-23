/**
 * verify_browser.mjs — 用真实浏览器验证实战成品（CDP 驱动，无需 playwright）。
 *
 * 为什么不用 playwright：装包要走 npm，网络不稳时会卡住。
 * 系统自带 Chrome，只要用 DevTools Protocol（CDP）发几条命令就能：
 *   打开页面 → 等渲染 → 读 DOM → 收集 console 报错 → 模拟点击 → 再读 DOM
 *
 * 这比 SSR 验证真实得多：SSR 不跑 onMounted、不跑事件、拿不到浏览器 API。
 *
 * 用法：
 *   node 工具/verify_browser.mjs            # 跑全部
 *   node 工具/verify_browser.mjs p1 p3      # 只跑指定
 *
 * 前置：各实战的 vite dev server 已在运行（端口见 PORTS）。
 */

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const CDP_PORT = 9222
const USER_DIR = '/tmp/vtb-chrome-profile'

/** 端口来自 item4-runtime 的 servers.json（vite dev server 约定） */
const PORTS = { p1: 5181, p2: 5182, p3: 5183, p4: 5184, p5: 5185, p6: 5186, p7: 5187, p9: 5189, p10: 5190, p12: 5192, p12d: 5192 }

/** 每个实战：URL 路径 + 页面上必须出现的文案 + 要点的按钮文字 */
const CASES = [
  { key: 'p1', name: 'P1 个人名片站', path: '/', expect: ['小林同学'], click: '换一句签名' },
  { key: 'p2', name: 'P2 校园公告板', path: '/', expect: ['公告'], click: null },
  { key: 'p3', name: 'P3 小组件库', path: '/', expect: ['在售'], click: null },
  { key: 'p4', name: 'P4 点赞投票器', path: '/', expect: ['口碑得分'], click: '👍' },
  { key: 'p5', name: 'P5 记账小账本', path: '/', expect: ['总收入', '总支出'], click: null },
  { key: 'p6', name: 'P6 番茄钟', path: '/', expect: ['番茄'], click: '开始' },
  { key: 'p7', name: 'P7 本地笔记', path: '/', expect: ['笔记'], click: null },
  { key: 'p9', name: 'P9 每日一言壁纸', path: '/', expect: ['一言'], click: null },
  { key: 'p10', name: 'P10 活动报名表单', path: '/', expect: ['报名'], click: null },
  { key: 'p12', name: 'P12 前台商城·首页（列表+筛选）', path: '/', expect: ['Campus2Hand', '共 10 件闲置'], click: null },
  { key: 'p12d', name: 'P12 前台商城·详情页加购', path: '/goods/3', expect: ['全新瑜伽垫', '留言'], click: '加入购物车' }
]

// ── 极简 CDP 客户端 ──────────────────────────────────────────
function httpGet(pathname) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: CDP_PORT, path: pathname }, (res) => {
      let d = ''
      res.on('data', (c) => (d += c))
      res.on('end', () => resolve(d))
    }).on('error', reject)
  })
}

class CDP {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    this.events = []
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data)
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)
      } else if (msg.method) {
        this.events.push(msg)
      }
    })
  }
  send(method, params = {}) {
    const id = ++this.id
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id)
          reject(new Error(`${method} 超时`))
        }
      }, 30000)
    })
  }
  /** 在页面里执行 JS，返回值 */
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true
    })
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
    }
    return r.result.value
  }
}

async function connect() {
  const WebSocket = (await import('node:http')).default
  void WebSocket
  // Node 22 自带 WebSocket（全局）
  const list = JSON.parse(await httpGet('/json/list'))
  const page = list.find((t) => t.type === 'page')
  const ws = new globalThis.WebSocket(page.webSocketDebuggerUrl)
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true })
    ws.addEventListener('error', rej, { once: true })
  })
  return new CDP(ws)
}

async function main() {
  const only = process.argv.slice(2)
  const targets = only.length ? CASES.filter((c) => only.includes(c.key)) : CASES

  // 起 Chrome（带调试端口）
  fs.rmSync(USER_DIR, { recursive: true, force: true })
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run',
    `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${USER_DIR}`,
    'about:blank'
  ], { detached: true, stdio: 'ignore' })
  chrome.unref()

  // 等 CDP 起来
  let ready = false
  for (let i = 0; i < 40; i++) {
    try { await httpGet('/json/version'); ready = true; break } catch { await new Promise((r) => setTimeout(r, 500)) }
  }
  if (!ready) {
    console.log('❌ Chrome 调试端口没起来')
    process.exit(1)
  }

  const cdp = await connect()
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Log.enable')

  let pass = 0
  const failures = []

  for (const c of targets) {
    const port = PORTS[c.key]
    const url = `http://127.0.0.1:${port}${c.path}`
    try {
      // 清空 console 事件
      cdp.events.length = 0
      await cdp.send('Page.navigate', { url })
      // 等页面加载 + Vue 挂载
      await new Promise((r) => setTimeout(r, 2500))

      const info = await cdp.eval(`(() => {
        const app = document.querySelector('#app')
        const text = (app?.innerText || '').replace(/\\s+/g, ' ').trim()
        const buttons = [...document.querySelectorAll('button')].map(b => b.textContent.trim()).filter(Boolean)
        return { text, buttons, htmlLen: (app?.innerHTML || '').length }
      })()`)

      if (!info.htmlLen) throw new Error('#app 里没有任何内容（渲染失败）')
      if (info.text.length < 10) throw new Error(`页面近乎空白：${info.text.length} 字符`)

      const missing = c.expect.filter((k) => !info.text.includes(k))
      if (missing.length) throw new Error(`页面缺少预期内容：${missing.join('、')}`)

      // 收集浏览器报错（favicon 之类的 404 不算失败）
      const errs = cdp.events
        .filter((e) => e.method === 'Log.entryAdded' && e.params.entry.level === 'error')
        .filter((e) => !/favicon/i.test(`${e.params.entry.url || ''} ${e.params.entry.text}`))
        .map((e) => e.params.entry.text)
      if (errs.length) throw new Error(`浏览器控制台报错：${errs[0].slice(0, 140)}`)

      // 交互：点一个按钮，看 DOM 变没变
      let inter = '无按钮可点'
      if (c.click) {
        const before = info.text
        const clicked = await cdp.eval(`(() => {
          const btn = [...document.querySelectorAll('button')].find(b => b.textContent.includes(${JSON.stringify(c.click)}))
          if (!btn) return false
          btn.click()
          return true
        })()`)
        if (!clicked) throw new Error(`找不到按钮「${c.click}」`)
        await new Promise((r) => setTimeout(r, 600))
        const after = await cdp.eval(`(document.querySelector('#app')?.innerText || '').replace(/\\s+/g,' ').trim()`)
        inter = after !== before ? `点「${c.click}」后内容变化 ✅` : `点「${c.click}」后内容未变 ⚠️`
      }

      pass++
      console.log(`  ✅ ${c.key} ${c.name} —— ${info.text.length} 字符 / ${info.buttons.length} 按钮 · ${inter}`)
    } catch (e) {
      failures.push({ c, err: e })
      console.log(`  ❌ ${c.key} ${c.name} —— ${String(e.message).slice(0, 130)}`)
    }
  }

  console.log(`\n浏览器实测 ${targets.length} 个实战：通过 ${pass}，失败 ${failures.length}`)
  if (failures.length) {
    console.log('\n失败详情：')
    for (const f of failures) console.log(`  ${f.c.key}: ${f.err.message}`)
    process.exitCode = 1
  }
  try { process.kill(-chrome.pid) } catch {}
  process.exit(process.exitCode ?? 0)
}

main()
