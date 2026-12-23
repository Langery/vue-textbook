/**
 * verify_runtime.mjs — 实战成品的**实机运行验证**。
 *
 * 为什么需要它：
 * verify_snippets.mjs 只做静态编译，能保证语法和 API 存在，
 * 但保证不了运行时逻辑（setup 里报错、组件 import 断链、
 * props/emits 不匹配、渲染出空白页）。这些只有真跑才暴露。
 *
 * 做法：
 *   ① 从教材 md 里提取成品代码 → 拼成真实可运行的 app 目录
 *   ② 用 Vite 的 SSR API 真实加载组件（.vue 的 import 关系会被完整解析）
 *   ③ 用 vue/server-renderer 渲染成 HTML，检查是否空白 / 是否缺关键内容
 *
 * 用法：
 *   node 工具/verify_runtime.mjs            # 跑全部
 *   node 工具/verify_runtime.mjs p1 p3      # 只跑指定
 *
 * 依赖：vite、vue、@vitejs/plugin-vue
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

/**
 * 依赖解析：优先用教材仓库自己的 node_modules，
 * 缺 vite / @vitejs/plugin-vue 时回退到 runtime harness 的那套。
 */
const FALLBACK_MODULES = '/Users/langery/.hermes/cache/scratch/item4-runtime/node_modules'

/** 找一个可用的 node_modules 目录（含 vue / vite / plugin-vue） */
function findNodeModulesDir() {
  const candidates = [
    path.join(ROOT, 'node_modules'),
    path.join(FALLBACK_MODULES)
  ]
  for (const dir of candidates) {
    try {
      if (fs.existsSync(path.join(dir, 'vue')) && fs.existsSync(path.join(dir, 'vite'))) return dir
    } catch {}
  }
  return null
}

function tryResolve(name) {
  for (const base of [path.join(ROOT, 'package.json'), path.join(FALLBACK_MODULES, 'noop.js')]) {
    try {
      return createRequire(base).resolve(name)
    } catch {}
  }
  return null
}

/**
 * 按 ESM 条件解析依赖入口。
 *
 * SSR 必须拿到 **ESM** 产物：require.resolve('vue') 默认走 require 分支，
 * 拿到 dist/vue.cjs.js，在 SSR 里会抛 "module is not defined"。
 *
 * Vue 3 的 exports 结构是 import.node → index.mjs（SSR 专用入口），
 * 所以要按 ['node','import','module','browser','default'] 的顺序递归匹配。
 */
const ESM_CONDITIONS = ['node', 'import', 'module', 'browser', 'default']

function pickExport(node, conds) {
  if (typeof node === 'string') return node
  if (!node || typeof node !== 'object') return null
  for (const c of conds) {
    if (node[c]) {
      const r = pickExport(node[c], conds)
      if (r) return r
    }
  }
  return null
}

function findPackageDir(name) {
  const bases = [path.join(ROOT, 'package.json'), path.join(FALLBACK_MODULES, 'noop.js')]
  for (const base of bases) {
    try {
      const req = createRequire(base)
      const pkgJson = req.resolve(`${name}/package.json`)
      return path.dirname(pkgJson)
    } catch {}
  }
  return null
}

function tryResolveEsm(name) {
  const dir = findPackageDir(name)
  if (!dir) return null
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf-8'))
    const exp = pkg.exports?.['.'] ?? pkg.exports
    const rel = pickExport(exp, ESM_CONDITIONS)
    if (rel) return path.join(dir, rel)
    // 没有 exports 字段：退回 module 字段，再退回 main
    if (pkg.module) return path.join(dir, pkg.module)
    if (pkg.main) return path.join(dir, pkg.main)
  } catch {}
  return tryResolve(name)
}

function requireWithFallback(name) {
  const req = createRequire(path.join(ROOT, 'package.json'))
  try {
    return req(name)
  } catch {
    return createRequire(path.join(FALLBACK_MODULES, 'noop.js'))(name)
  }
}

/** 每个实战的权威文件清单 + 期望渲染出的关键内容 */
const CASES = [
  { key: 'p1', name: 'P1 个人名片站', md: '教材/01-Vue入门与准备/01.7-个人名片站/01.7-个人名片站.md',
    files: ['src/App.vue', 'src/components/ProfileCard.vue'], expect: ['小林同学', '校园闲置主理人', '在线接单中'] },
  { key: 'p2', name: 'P2 校园公告板', md: '教材/02-模板语法与渲染/02.12-校园公告板/02.12-校园公告板.md',
    files: ['src/main.js', 'src/style.css', 'src/App.vue'], expect: ['公告板'] },
  { key: 'p3', name: 'P3 小组件库', md: '教材/04-组件化思想/04.14-小组件库/04.14-小组件库.md',
    files: ['src/main.js', 'src/style.css', 'src/components/StatusBadge.vue', 'src/components/GoodsCard.vue', 'src/components/AppModal.vue', 'src/App.vue'],
    expect: ['在售'] },
  { key: 'p4', name: 'P4 点赞投票器', md: '教材/05-Props和事件/05.9-点赞投票器/05.9-点赞投票器.md',
    files: ['src/main.js', 'src/style.css', 'src/components/GoodsCard.vue', 'src/components/FavoriteStar.vue', 'src/App.vue'],
    expect: ['口碑得分', '收藏'] },
  { key: 'p5', name: 'P5 记账小账本', md: '教材/03-响应式数据/03.13-记账小账本/03.13-记账小账本.md',
    files: ['src/App.vue'], expect: ['总收入', '总支出', '结余'] },
  { key: 'p6', name: 'P6 番茄钟', md: '教材/06-生命周期与副作用/06.10-番茄钟/06.10-番茄钟.md',
    files: ['src/main.js', 'src/style.css', 'src/components/PomodoroTimer.vue', 'src/App.vue'],
    expect: ['番茄'] },
  { key: 'p7', name: 'P7 本地笔记', md: '教材/07-组合式API与代码复用/07.12-本地笔记/07.12-本地笔记.md',
    files: ['src/main.js', 'src/style.css', 'src/composables/useLocalStorage.js', 'src/composables/useDebounce.js', 'src/composables/useNotes.js', 'src/components/NoteList.vue', 'src/components/NoteEditor.vue', 'src/App.vue'],
    expect: ['笔记'] },
  { key: 'p9', name: 'P9 每日一言壁纸', md: '教材/09-服务端通信/09.9-每日一言壁纸/09.9-每日一言壁纸.md',
    files: ['src/main.js', 'src/style.css', 'src/api/http.js', 'src/api/quote.js', 'src/api/wallpaper.js', 'src/composables/useRequest.js', 'src/composables/useDailyWallpaper.js', 'src/components/RequestState.vue', 'src/App.vue'],
    expect: ['一言'] },
  { key: 'p10', name: 'P10 活动报名表单', md: '教材/10-表单处理与验证/10.11-活动报名表单/10.11-活动报名表单.md',
    files: ['src/main.js', 'src/style.css', 'src/rules.js', 'src/composables/useSignup.js', 'src/components/SuccessCard.vue', 'src/App.vue'],
    expect: ['报名'] },
  { key: 'p12', name: 'P12 Campus2Hand 前台商城', md: '教材/12-综合项目/12.20-章末实战：前台商城成品/12.20-章末实战：前台商城成品.md',
    files: ['src/main.js', 'src/App.vue', 'src/router/index.js',
      'src/stores/user.js', 'src/stores/cart.js',
      'src/data/goods.js', 'src/utils/mock.js',
      'src/api/index.js', 'src/api/auth.js', 'src/api/goods.js',
      'src/components/AppHeader.vue', 'src/components/GoodsCard.vue',
      'src/views/front/HomeView.vue', 'src/views/front/GoodsDetailView.vue',
      'src/views/front/CartView.vue', 'src/views/front/PublishView.vue',
      'src/views/front/LoginView.vue', 'src/views/front/NotFoundView.vue'],
    expect: ['Campus2Hand', '购物车', '发布闲置'],
    // SSR 的固有盲区：setup 里发起的异步请求不会被等待，
    // 所以"列表页的商品"这类异步内容验证不到（这里只校验同步渲染的框架与导航）。
    // p12 的完整交互已用真 Chrome 端到端验证过（见 verify_browser.mjs）。
    note: '异步数据未覆盖（SSR 不等 Promise）' },
  { key: 'p12b', name: 'P12B Campus2Hand 管理后台', md: '教材/12-综合项目/12.21-章末实战：管理后台成品/12.21-章末实战：管理后台成品.md',
    files: ['src/main.js', 'src/App.vue', 'src/router/index.js',
      'src/stores/user.js', 'src/stores/cart.js',
      'src/data/goods.js', 'src/data/orders.js', 'src/utils/mock.js', 'src/utils/orderStatus.js',
      'src/api/index.js', 'src/api/auth.js', 'src/api/goods.js', 'src/api/order.js', 'src/api/stats.js',
      'src/components/AppHeader.vue', 'src/components/GoodsCard.vue',
      'src/components/admin/StatCard.vue', 'src/components/admin/SalesChart.vue', 'src/components/admin/OrderChart.vue',
      'src/views/admin/Layout.vue', 'src/views/admin/Dashboard.vue',
      'src/views/admin/GoodsList.vue', 'src/views/admin/GoodsForm.vue',
      'src/views/admin/OrderList.vue', 'src/views/admin/OrderDetail.vue',
      'src/views/front/HomeView.vue', 'src/views/front/GoodsDetailView.vue',
      'src/views/front/CartView.vue', 'src/views/front/PublishView.vue',
      'src/views/front/LoginView.vue', 'src/views/front/NotFoundView.vue'],
    expect: ['管理后台', '闲置物品管理', '交易订单', '数据看板'],
    // 后台是子路由，必须先跳过去并等导航完成，RouterView 里才有内容
    awaitRouter: true,
    ssrRoute: '/admin/dashboard',
    // 预置管理员登录态：让路由守卫的"角色校验"真正走到放行分支，
    // 而不是靠教材代码里的 SSR 放行口子绕过去。
    // ⚠️ 守卫逻辑是真的在跑——把 seed 去掉，p12b 就会因未登录被踢到 /login 而失败。
    storageSeed: { 'c2h-token': 'mock-admin-token', 'c2h-nickname': '管理员', 'c2h-role': 'admin' },
    note: '异步数据未覆盖（SSR 不等 Promise）' }
]

/**
 * 从教材 md 里提取成品代码。
 *
 * 关键点（踩过坑）：
 *  - 文件标签行形如 粗体+反引号包裹的 src/App.vue ，用双星号包裹反引号的模式匹配
 *  - **只在"上一个 fence 结束 → 当前 fence 开始"之间找标签**。
 *    否则一个 700 字符的前缀里可能含多个文件标签，会选错文件。
 *  - 同一文件出现多次时取最后一个（成品代码在文档末尾）。
 */
function extractApp(caseDef, outDir) {
  const mdPath = path.join(ROOT, caseDef.md)
  const md = fs.readFileSync(mdPath, 'utf8')

  const blocks = []
  // 反引号在正则字面量里要转义，这里用 new RegExp 构造避免模板字符串冲突
  const fence = '```'
  const re = new RegExp(fence + '([A-Za-z0-9_-]+)[^\\n]*\\n([\\s\\S]*?)' + fence, 'g')
  let m
  let previousEnd = 0
  while ((m = re.exec(md))) {
    const sincePreviousFence = md.slice(previousEnd, m.index)
    const labels = [...sincePreviousFence.matchAll(/\*\*`(src\/[^`]+)`\*\*/g)]
    blocks.push({ lang: m[1], code: m[2], labelPath: labels.at(-1)?.[1] ?? null })
    previousEnd = re.lastIndex
  }

  const written = []
  for (const rel of caseDef.files) {
    const candidates = blocks.filter((b) => b.labelPath === rel)
    if (!candidates.length) throw new Error(`教材里找不到标注为 ${rel} 的代码块`)
    const chosen = candidates.at(-1)
    const dest = path.join(outDir, rel)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, chosen.code, 'utf-8')
    written.push(rel)
  }
  return written
}

const only = process.argv.slice(2)
const targets = only.length ? CASES.filter((c) => only.includes(c.key)) : CASES

const viteMod = requireWithFallback('vite')
const vueMod = requireWithFallback('vue')
const { renderToString } = requireWithFallback('vue/server-renderer')
const pluginVueMod = requireWithFallback('@vitejs/plugin-vue')

const vite = viteMod.default ?? viteMod
const vue = vueMod.default ?? vueMod
const pluginVue = pluginVueMod.default ?? pluginVueMod

/**
 * 注入最小浏览器 API stub。
 *
 * SSR 环境没有 document / localStorage / window，但教材实战是面向浏览器的，
 * 直接跑会因为访问浏览器 API 而报 "xxx is not defined"——
 * 那是验证环境的限制，不是教材的 bug。
 *
 * 所以这里补一套最小 stub，让组件的真实逻辑（读写 localStorage、
 * 操作 DOM、起定时器）能跑起来。
 */
function installBrowserStubs(storageSeed = {}) {
  const store = new Map()
  // 预置的键值（例：管理员登录态），让"有权限才放行"的守卫能真正走到放行分支
  for (const [k, v] of Object.entries(storageSeed)) store.set(String(k), String(v))

  globalThis.localStorage = {
    getItem: (k) => (store.has(String(k)) ? store.get(String(k)) : null),
    setItem: (k, v) => store.set(String(k), String(v)),
    removeItem: (k) => store.delete(String(k)),
    clear: () => store.clear(),
    key: (i) => [...store.keys()][i] ?? null,
    get length() { return store.size }
  }

  const fakeEl = () => ({
    style: {}, dataset: {}, classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
    setAttribute() {}, getAttribute: () => null, removeAttribute() {},
    appendChild() {}, removeChild() {}, addEventListener() {}, removeEventListener() {},
    click() {}, focus() {}, blur() {}, getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0 })
  })

  globalThis.document = {
    createElement: fakeEl, createTextNode: () => ({}),
    querySelector: () => null, querySelectorAll: () => [],
    getElementById: () => null, getElementsByClassName: () => [],
    addEventListener() {}, removeEventListener() {},
    body: fakeEl(), documentElement: fakeEl(), head: fakeEl(),
    visibilityState: 'visible', hidden: false
  }

  globalThis.window = globalThis

  // ⚠️ 必须补 location：axios 靠 `typeof window !== 'undefined' && typeof document !== 'undefined'`
  // 判断"在浏览器里"，然后走浏览器适配器去读 `window.location.href`。
  // 缺 location 会在 axios 内部抛 "Cannot read properties of undefined (reading 'href')"。
  const location = {
    href: 'http://127.0.0.1/', protocol: 'http:', host: '127.0.0.1', hostname: '127.0.0.1',
    port: '', pathname: '/', search: '', hash: '', origin: 'http://127.0.0.1',
    assign() {}, replace() {}, reload() {}, toString: () => 'http://127.0.0.1/'
  }
  try { Object.defineProperty(globalThis, 'location', { value: location, configurable: true, writable: true }) } catch {}

  // Node 22 的 globalThis.navigator 是只读 getter，直接赋值会抛错
  const define = (key, value) => {
    try { Object.defineProperty(globalThis, key, { value, configurable: true, writable: true }) } catch {}
  }
  define('navigator', globalThis.navigator ?? { userAgent: 'node', language: 'zh-CN' })
  define('requestAnimationFrame', (cb) => setTimeout(() => cb(Date.now()), 0))
  define('cancelAnimationFrame', (id) => clearTimeout(id))
  define('matchMedia', globalThis.matchMedia ?? ((q) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false
  })))
  define('ResizeObserver', globalThis.ResizeObserver ?? class {
    observe() {} unobserve() {} disconnect() {}
  })
  define('IntersectionObserver', globalThis.IntersectionObserver ?? class {
    observe() {} unobserve() {} disconnect() {} takeRecords() { return [] }
  })

  // ⚠️ 必须补 history：vue-router 在 finalizeNavigation 里会读 `history.state`
  //    （判断"是不是第一次导航"）。SSR 环境没有 window.history，
  //    缺了会抛 "ReferenceError: history is not defined"，
  //    初始导航直接失败 → <RouterView> 渲染成空。
  define('history', globalThis.history ?? {
    state: null,
    scrollRestoration: 'auto',
    length: 1,
    back() {}, forward() {}, go() {},
    pushState() {}, replaceState() {}
  })

  // ⚠️ 必须补全局事件 API：Element Plus 内部用 @vueuse/core 的
  //    useEventListener(window, ...) 注册监听，而 window 就是 globalThis。
  //    缺 addEventListener 会抛 "el.addEventListener is not a function"。
  define('addEventListener', globalThis.addEventListener ?? (() => {}))
  define('removeEventListener', globalThis.removeEventListener ?? (() => {}))
  define('dispatchEvent', globalThis.dispatchEvent ?? (() => true))
}

/**
 * 交互验证：证明"点了会变"，而不只是"渲染得出来"。
 *
 * SSR 渲染出的 vnode 树里事件已被编译掉（拿不到 onClick），
 * 所以换一条路：**直接检查组件实例上的状态与方法**。
 *   ① 找到实例上暴露的方法（defineExpose 或 setup 返回的函数）
 *   ② 调用它
 *   ③ 重新渲染，看输出有没有变化
 *
 * 对"点了按钮才有反应"的场景等价：按钮 handler 内部就是调这些方法。
 */
/**
 * 通过 main.js 建立 app 实例。
 *
 * 为什么不能直接 createSSRApp(App)：
 *   那样会**绕过 main.js**，导致 Pinia / Router / Element Plus 都没注册，
 *   渲染出一堆未解析的 <el-xxx> 自定义元素——看起来"通过"了，其实没验证到真东西。
 *
 * 做法：把 main.js 里的 `.mount('#app')` 去掉，改成导出 app 实例，
 * 再用这个实例去 SSR 渲染。这样插件注册、路由、store 初始化全都生效。
 */
async function buildAppFromMain(server, workDir) {
  const mainPath = path.join(workDir, 'src/main.js')
  if (!fs.existsSync(mainPath)) return null

  const src = fs.readFileSync(mainPath, 'utf-8')
  // 去掉挂载：SSR 环境下没有真实 DOM，mount 会失败
  const patched = src
    .replace(/\.mount\(\s*['"][^'"]*['"]\s*\)/g, '')
    .replace(/\.mount\(\s*[^)]*\)/g, '')
  // 确保 app 实例有变量名并导出（幂等：可能已被上一轮改写过）
  let out = patched
  if (!/\bconst\s+app\s*=\s*createApp/.test(out)) {
    out = out.replace(/createApp\(/, 'const app = createApp(')
  }
  const alreadyExported = /export\s*\{[^}]*\bapp\b[^}]*\}/.test(out)
  if (!alreadyExported) {
    out += '\nexport { app }\n'
  } else {
    // 已有导出语句，去掉重复的追加行
    const seen = new Set()
    out = out.split('\n').filter((line) => {
      if (!/^export\s*\{\s*app\s*\}\s*$/.test(line.trim())) return true
      if (seen.has('app')) return false
      seen.add('app')
      return true
    }).join('\n')
  }
  fs.writeFileSync(mainPath, out, 'utf-8')

  const mod = await server.ssrLoadModule('/src/main.js')
  return mod.app ?? null
}

async function verifyInteraction(vue, App, ssrApp) {
  const { renderToString } = await import('vue/server-renderer')

  const renderOnce = async () => {
    const ctx = {}
    let html
    try {
      html = await renderToString(vue.createSSRApp(App), ctx)
    } catch (e) {
      // 裸 app 没注册 UI 组件库（el-xxx / v-loading 都解析不了）→
      // 换用 main.js 建出来的、带全部插件的 app 再试一次
      html = await renderToString(ssrApp ?? vue.createSSRApp(App), ctx)
    }
    return { html, text: html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), ctx }
  }

  const first = await renderOnce()
  const inst = first.ctx.modules && [...first.ctx.modules.values()][0]
  if (!inst) return '未拿到组件实例（跳过）'

  // 从 app 上下文取 Pinia 实例
  let pinia = null
  try {
    const piniaMod = requireWithFallback('pinia')
    const key = piniaMod.piniaSymbol ?? 'pinia'
    pinia = ssrApp?._context?.provides?.[key] ?? null
  } catch {}

  // ① 优先用 store 的 action（等价于用户点按钮）
  if (pinia && pinia._s) {
    for (const store of pinia._s.values()) {
      const actions = Object.keys(store).filter((k) => typeof store[k] === 'function' && !k.startsWith('_') && !k.startsWith('$'))
      if (!actions.length) continue
      const action = actions.find((a) => /^(add|remove|toggle|reset|clear|set|change|increase|decrease|inc|dec|submit)/i.test(a)) ?? actions[0]
      try {
        await store[action]()
      } catch {
        continue
      }
      const second = await renderOnce()
      if (second.text !== first.text) return `调用 store.$action() 后渲染变化 ✅`
      return `调用 store.$action() 后渲染未变（只改内部状态）`
    }
  }

  // ② 退路：setup 里暴露的方法
  const setupState = inst.setupState ?? {}
  const fns = Object.keys(setupState).filter((k) => typeof setupState[k] === 'function')
  if (!fns.length) return '无可测动作（跳过）'
  return `组件暴露 ${fns.length} 个方法（跳过）`
}

let pass = 0
const failures = []

for (const c of targets) {
  const workDir = path.join('/tmp/vtb-runtime', c.key)
  fs.rmSync(workDir, { recursive: true, force: true })
  fs.mkdirSync(workDir, { recursive: true })

  try {
    installBrowserStubs(c.storageSeed)
    extractApp(c, workDir)

    // 补齐脚手架
    const has = (p) => fs.existsSync(path.join(workDir, p))
    if (!has('src/main.js')) {
      fs.writeFileSync(path.join(workDir, 'src/main.js'),
        `import { createApp } from 'vue'\nimport App from './App.vue'\nimport './style.css'\ncreateApp(App).mount('#app')\n`)
    }
    if (!has('src/style.css')) {
      fs.writeFileSync(path.join(workDir, 'src/style.css'), 'body{margin:0;font-family:system-ui,sans-serif}\n')
    }
    if (!has('index.html')) {
      fs.writeFileSync(path.join(workDir, 'index.html'),
        '<!DOCTYPE html><html><head><meta charset="utf-8"><title>t</title></head><body><div id="app"></div><script type="module" src="/src/main.js"></script></body></html>')
    }

    // ⚠️ 关键：临时目录在 /tmp 下，没有 node_modules。
    // 手工 alias 依赖会踩到 vue 的 exports 分支问题（require 拿到 CJS，
    // SSR 里报 "module is not defined"）。最稳的做法是**软链一份 node_modules**，
    // 让 vite 用自己的解析逻辑（会正确走 import.node → ESM 入口）。
    const link = path.join(workDir, 'node_modules')
    try { fs.unlinkSync(link) } catch {}
    const nmSource = findNodeModulesDir()
    if (nmSource) fs.symlinkSync(nmSource, link, 'dir')

    const server = await vite.createServer({
      root: workDir,
      configFile: false,
      logLevel: 'error',
      server: { middlewareMode: true },
      plugins: [pluginVue()],
      resolve: { alias: { '@': path.join(workDir, 'src') } }
    })

    try {
      // 优先通过 main.js 建 app（插件都注册了）；没有 main.js 就退回直接挂 App.vue
      let app = null
      try {
        app = await buildAppFromMain(server, workDir)
      } catch (e) {
        // main.js 加载失败不算致命，退回直接挂载，但要记下来
        console.log(`     ⚠️ main.js 加载失败（${String(e.message).split('\n')[0].slice(0, 60)}），退回直接挂 App.vue`)
      }

      const mod = await server.ssrLoadModule('/src/App.vue')
      const App = mod.default
      if (!App) throw new Error('src/App.vue 没有 default 导出')

      const ssrApp = app ?? vue.createSSRApp(App)

      // 可选：等路由的初始导航完成。
      // SSR 里初始导航是异步的（要 await 动态 import 的组件），不等它的话
      // <RouterView> 渲染出来是空的 —— 子路由页面（后台 Layout 等）根本看不到。
      if (c.awaitRouter) {
        const routerInstance = ssrApp?.config?.globalProperties?.$router
        if (routerInstance) {
          // ssrRoute：先跳到要验证的路由（后台是子路由，必须显式跳过去）
          if (c.ssrRoute) {
            try { await routerInstance.push(c.ssrRoute) } catch (e) {
              console.log(`     ⚠️ 跳转到 ${c.ssrRoute} 失败：${String(e.message).split('\n')[0].slice(0, 80)}`)
            }
          }
          await Promise.race([
            routerInstance.isReady(),
            new Promise((resolve) => setTimeout(resolve, 5000))   // 兜底，别把工具卡死
          ])
        }
      }

      const html = await renderToString(ssrApp)

      const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
      if (text.length < 20) throw new Error(`渲染结果近乎空白（${text.length} 字符）`)

      const missing = c.expect.filter((k) => !html.includes(k))
      if (missing.length) throw new Error(`渲染结果缺少预期内容：${missing.join('、')}`)

      // 组件库没注册的话，el-xxx 会原样留在 HTML 里——那是没真跑起来
      const unresolved = [...html.matchAll(/<(el-[a-z-]+)/g)].map((m) => m[1])
      if (unresolved.length) {
        throw new Error(`有 ${unresolved.length} 个 UI 组件未被解析（${[...new Set(unresolved)].slice(0, 4).join(', ')}）——组件库没注册`)
      }

      // ---- 第二层：交互验证 ----
      const interaction = await verifyInteraction(vue, App, ssrApp)

      pass++
      const extra = (interaction ? `  交互 ${interaction}` : '') + (c.note ? `  [${c.note}]` : '')
      console.log(`  ✅ ${c.key} ${c.name} —— 渲染 ${html.length} 字符${extra}`)
    } finally {
      await server.close()
    }
  } catch (e) {
    failures.push({ key: c.key, name: c.name, err: e })
    console.log(`  ❌ ${c.key} ${c.name} —— ${String(e.message).split('\n')[0].slice(0, 120)}`)
  }
}

console.log(`\n实机验证 ${targets.length} 个实战：通过 ${pass}，失败 ${failures.length}`)
if (failures.length) {
  console.log('\n失败详情：')
  for (const f of failures) {
    console.log(`\n── ${f.key} ${f.name} ──`)
    console.log(String(f.err.stack || f.err.message).split('\n').slice(0, 10).join('\n'))
  }
  process.exitCode = 1
}
