/**
 * 前置知识缺口扫描（读者视角通读 · 机械部分）
 *
 * 教学书最隐蔽的一类问题：**某个 API 在代码里被用了，但前面从没讲过**。
 * 编译器不会报错、校验器查不出来，只有真正跟着写的人才会卡住。
 *
 * 判定逻辑：
 *   对每个概念 C，算出三个位置（全书顺序 = 章节序 → 小节序 → 行号）：
 *     teachPos —— C 首次出现在**标题**里（说明这一节在讲它）
 *     prosePos —— C 首次出现在**正文散文**里（顺带提过，算半个铺垫）
 *     codeUses —— C 在**可执行代码块**里的所有使用位置
 *
 *   若某次 codeUse 早于 teachPos **且** 早于 prosePos，
 *   说明读者在"完全不知道这个 API 是什么"的状态下就看到了它 → 报为缺口。
 *
 * 为什么要剥注释：代码注释里常写「这里不需要 ref」这种说明，
 * 里面提到 API 不等于「使用」了 API。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(new URL(import.meta.url).pathname)
const BOOK = path.join(__dirname, '..', '教材')

// ── 概念清单：Vue API + 本书会引入的第三方 API ──
const CONCEPTS = {
  // 响应式
  ref: 'ref', reactive: 'reactive', computed: 'computed', watch: 'watch',
  watchEffect: 'watchEffect', shallowRef: 'shallowRef', shallowReactive: 'shallowReactive',
  toRef: 'toRef', toRefs: 'toRefs', toRaw: 'toRaw', markRaw: 'markRaw',
  readonly: 'readonly', unref: 'unref', isRef: 'isRef', isReactive: 'isReactive',
  nextTick: 'nextTick', customRef: 'customRef', triggerRef: 'triggerRef',
  effectScope: 'effectScope', onWatcherCleanup: 'onWatcherCleanup', onScopeDispose: 'onScopeDispose',
  // 生命周期
  onMounted: 'onMounted', onUnmounted: 'onUnmounted', onBeforeMount: 'onBeforeMount',
  onBeforeUnmount: 'onBeforeUnmount', onUpdated: 'onUpdated', onBeforeUpdate: 'onBeforeUpdate',
  onActivated: 'onActivated', onDeactivated: 'onDeactivated',
  onErrorCaptured: 'onErrorCaptured', onRenderTracked: 'onRenderTracked',
  // 组件
  defineProps: 'defineProps', defineEmits: 'defineEmits', defineModel: 'defineModel',
  defineExpose: 'defineExpose', defineOptions: 'defineOptions', defineSlots: 'defineSlots',
  useTemplateRef: 'useTemplateRef', Teleport: 'Teleport', Suspense: 'Suspense',
  KeepAlive: 'KeepAlive', Fragment: 'Fragment',
  // 组合式
  provide: 'provide', inject: 'inject', useSlots: 'useSlots', useAttrs: 'useAttrs',
  // 模板指令
  vModel: 'v-model', vFor: 'v-for', vIf: 'v-if', vShow: 'v-show', vBind: 'v-bind',
  vOn: 'v-on', vHtml: 'v-html', vText: 'v-text', vMemo: 'v-memo', vOnce: 'v-once',
  vPre: 'v-pre', vSlot: 'v-slot', vModelValue: 'modelValue',
  // 路由
  useRouter: 'useRouter', useRoute: 'useRoute', RouterLink: 'RouterLink',
  RouterView: 'RouterView', beforeEach: 'beforeEach', createRouter: 'createRouter',
  createWebHistory: 'createWebHistory', createWebHashHistory: 'createWebHashHistory',
  // Pinia
  defineStore: 'defineStore', storeToRefs: 'storeToRefs', createPinia: 'createPinia',
  // Axios
  axios: 'axios', interceptors: 'interceptors', create: 'axios.create',
  // 表单
  useForm: 'useForm', defineField: 'defineField', useField: 'useField',
  defineRule: 'defineRule', handleSubmit: 'handleSubmit', yup: 'yup',
  // 测试
  flushPromises: 'flushPromises', shallowMount: 'shallowMount', mount: 'mount',
  vi: 'vi.', describe: 'describe', expect: 'expect',
  // 其他
  props: 'props', emit: 'emit', attrs: 'attrs', slots: 'slots',
  key: ':key', refAttr: 'ref=',
}

// ── 收集全书文件（章节序 → 小节序）──
/**
 * 小节号比较：必须按「章.节」两段数值比。
 * ⚠️ 不能用 parseFloat('03.10') —— 它会解析成 3.1，
 *    导致 03.10 排到 03.1 后面，整个第 3 章的顺序全乱。
 */
function secKey(name) {
  const m = name.match(/^(\d+)\.(\d+)/)
  if (!m) return [99, 99]
  return [Number(m[1]), Number(m[2])]
}

function collectFiles() {
  const dirs = fs.readdirSync(BOOK)
    .filter((d) => fs.statSync(path.join(BOOK, d)).isDirectory())
    .sort((a, b) => {
      const na = parseInt(a.slice(0, 2), 10), nb = parseInt(b.slice(0, 2), 10)
      return (Number.isNaN(na) ? 99 : na) - (Number.isNaN(nb) ? 99 : nb)
    })
  const files = []
  for (const d of dirs) {
    const sub = path.join(BOOK, d)
    // 小节是章目录下的**子目录**，每个子目录里放同名 .md
    const entries = fs.readdirSync(sub, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort((a, b) => {
        const [ca, sa] = secKey(a), [cb, sb] = secKey(b)
        return ca - cb || sa - sb
      })
    for (const s of entries) {
      const md = path.join(sub, s, `${s}.md`)
      if (fs.existsSync(md)) files.push(md)
    }
  }
  return files
}

/** 剥掉 JS 注释（双斜杠行注释 与 斜杠星号块注释） */
function stripComments(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/.*$/gm, '$1 ')
}

/** 把 md 拆成三类片段：标题 / 正文散文 / 可执行代码 */
function analyze(md) {
  const lines = md.split('\n')
  const heads = []   // { line, text }
  const prose = []   // { line, text }
  const codes = []   // { line, text, lang }
  let inFence = false
  let fenceLang = ''
  let fenceStart = 0
  let buf = []

  const flush = () => {
    if (!buf.length) return
    const text = buf.join('\n')
    if (/^(vue|js|javascript|ts|typescript|jsx|tsx)$/i.test(fenceLang)) {
      codes.push({ line: fenceStart, text: stripComments(text), lang: fenceLang })
    } else {
      prose.push({ line: fenceStart, text })
    }
    buf = []
  }

  lines.forEach((l, i) => {
    const m = l.match(/^\s*```(\w*)/)
    if (m) {
      if (!inFence) {
        inFence = true
        fenceLang = m[1] || ''
        fenceStart = i + 1
        buf = []
      } else {
        flush()
        inFence = false
        fenceLang = ''
      }
      return
    }
    if (inFence) { buf.push(l); return }
    if (/^#{1,4}\s/.test(l)) heads.push({ line: i + 1, text: l })
    else prose.push({ line: i + 1, text: l })
  })

  return { heads, prose, codes }
}

const files = collectFiles()
// 全书全局位置：(fileIndex, line)
const pos = (fi, ln) => fi * 100000 + ln

const info = {}
for (const [key, pat] of Object.entries(CONCEPTS)) {
  info[key] = { pat, teach: Infinity, prose: Infinity, uses: [] }
}

const fileMeta = []

files.forEach((f, fi) => {
  const md = fs.readFileSync(f, 'utf-8')
  const { heads, prose, codes } = analyze(md)
  fileMeta.push({ f, fi })

  for (const h of heads) {
    for (const [key, o] of Object.entries(info)) {
      if (o.teach === Infinity && new RegExp(`(?<![\\w$.])${o.pat.replace(/[.$]/g, '\\$&')}`, 'i').test(h.text)) {
        o.teach = pos(fi, h.line)
      }
    }
  }
  for (const p of prose) {
    for (const [key, o] of Object.entries(info)) {
      if (o.prose === Infinity && new RegExp(`(?<![\\w$.])${o.pat.replace(/[.$]/g, '\\$&')}`, 'i').test(p.text)) {
        o.prose = pos(fi, p.line)
      }
    }
  }
  for (const c of codes) {
    for (const [key, o] of Object.entries(info)) {
      const re = new RegExp(`(?<![\\w$.])${o.pat.replace(/[.$]/g, '\\$&')}`, 'i')
      if (re.test(c.text)) o.uses.push({ fi, line: c.line, fi2: fi })
    }
  }
})

const where = (p) => {
  if (p === Infinity) return '—'
  const fi = Math.floor(p / 100000)
  const ln = p % 100000
  const f = fileMeta[fi]
  return `${path.basename(path.dirname(f.f))}/${path.basename(f.f).replace('.md', '')}:${ln}`
}

// ── 输出 ──
const gaps = []
for (const [key, o] of Object.entries(info)) {
  if (o.teach === Infinity && o.prose === Infinity) continue   // 全书都没讲，跳过
  for (const u of o.uses) {
    const p = pos(u.fi, u.line)
    if (p < o.teach && p < o.prose) {
      gaps.push({ key, ...o, use: u })
      break   // 每个概念只报最早的那次
    }
  }
}

gaps.sort((a, b) => a.use.fi - b.use.fi || a.use.line - b.use.line)

console.log(`扫描 ${files.length} 个小节文件，${Object.keys(info).length} 个概念\n`)
if (!gaps.length) {
  console.log('✅ 没发现「未铺垫就使用」的概念')
} else {
  console.log(`发现 ${gaps.length} 处「代码里用了、但前面没讲过」的概念：\n`)
  for (const g of gaps) {
    const teachWhere = g.teach === Infinity ? '全书未在标题中讲解' : where(g.teach)
    const proseWhere = g.prose === Infinity ? '全书未在正文提及' : where(g.prose)
    console.log(`  ⚠️  ${g.key}`)
    console.log(`      首次使用于 : ${where(pos(g.use.fi, g.use.line))}`)
    console.log(`      标题讲解于 : ${teachWhere}`)
    console.log(`      正文提及于 : ${proseWhere}`)
    console.log()
  }
}
