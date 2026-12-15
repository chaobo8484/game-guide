/**
 * 从 assistant-ui / shadcn registry 手动安装组件。
 *
 * 为什么需要这个脚本：shadcn CLI 在拉取颜色配置时会超时
 * （https://ui.shadcn.com/r/colors/neutral.json），导致整个 add 失败。
 * 直接按 registry 契约下载文件更可靠。
 *
 * 用法：node scripts/install-registry.mjs
 */

import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const SRC = path.join(ROOT, 'src')

/** registry 项 → 本地落点 */
const ITEMS = [
  {
    url: 'https://r.assistant-ui.com/base/model-selector.json',
    // registry 里的 path 是相对 src 的
    map: (p) => path.join(SRC, p),
  },
  {
    url: 'https://r.assistant-ui.com/base/elements-model-selector.json',
    map: (p) => path.join(SRC, p),
  },
  {
    url: 'https://r.assistant-ui.com/base/elements-model-selection.json',
    map: (p) => path.join(SRC, p),
  },
  {
    url: 'https://ui.shadcn.com/r/styles/base-nova/command.json',
    // shadcn 官方 registry 的 path 是 registry/base-nova/ui/xxx.tsx
    map: (p) => path.join(SRC, 'components', 'ui', path.basename(p)),
  },
  {
    url: 'https://ui.shadcn.com/r/styles/base-nova/popover.json',
    map: (p) => path.join(SRC, 'components', 'ui', path.basename(p)),
  },
]

/** 修正 registry 里的路径写法差异 */
function normalize(content) {
  return content
    // shadcn CLI 的别名 bug：写成 "cn" 而不是 "@/lib/utils"
    .replaceAll('from "cn"', 'from "@/lib/utils"')
    .replaceAll("from 'cn'", "from '@/lib/utils'")
}

let written = 0
for (const item of ITEMS) {
  const res = await fetch(item.url)
  if (!res.ok) {
    console.error(`跳过 ${item.url}：HTTP ${res.status}`)
    continue
  }
  const json = await res.json()

  for (const file of json.files ?? []) {
    if (!file.content) continue
    const target = item.map(file.path)
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, normalize(file.content), 'utf8')
    const rel = path.relative(ROOT, target)
    console.log(`  -> ${rel}`)
    written++
  }
}

console.log(`\n完成，写入 ${written} 个文件`)
