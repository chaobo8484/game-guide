/**
 * 提供商图标（lobehub icons）。
 *
 * 为什么用子路径导入而不是 `import { DeepSeek } from '@lobehub/icons'`：
 *
 * 品牌的 index 会同时导出 `Avatar`，而 `Avatar` → `features/IconAvatar`
 * → `@lobehub/ui`。那是一个 13.5 MB、56 个依赖的包（还只是 peer，不在
 * 我们的直接依赖里），为了几个图标把它拉进产物完全不划算。
 *
 * 子路径 `@lobehub/icons/es/<Brand>/components/Color` 指向的单文件
 * 只依赖 react 和同目录的 style.mjs，没有任何 UI 包引用。
 *
 * 注意：包 `exports` 里写的 `./es/*​/Color` 实际指向不存在的文件（包的
 * 通配符写错了），真实路径必须带 `components/`。
 *
 * 形态说明：
 *   - OpenAI 官方没有彩色版本，只有单色 Mono。
 *   - 智谱用 ZAI（z.ai 的 Z 形标，纯黑），不用 Zhipu（那是「智」字变形标）。
 *     ZAI 只有 Mono，没有 Color。
 */

import type { ComponentType, SVGProps } from 'react'
import ZaiMono from '@lobehub/icons/es/ZAI/components/Mono'
import DeepSeekColor from '@lobehub/icons/es/DeepSeek/components/Color'
import OpenAIMono from '@lobehub/icons/es/OpenAI/components/Mono'
import KimiColor from '@lobehub/icons/es/Kimi/components/Color'

type IconComponent = ComponentType<
  SVGProps<SVGSVGElement> & { size?: number | string }
>

/**
 * 提供商 id → 图标组件。
 *
 * 键与 `LlmSettingsDialog` 里的 `ProviderPreset.id` 保持一致。
 * `custom` 没有品牌图标，渲染时回退到通用的钥匙图标。
 */
export const PROVIDER_ICONS: Record<string, IconComponent> = {
  glm: ZaiMono,
  deepseek: DeepSeekColor,
  openai: OpenAIMono,
  moonshot: KimiColor,
}

/** 取某个提供商的图标；没有则返回 undefined，由调用方回退 */
export function getProviderIcon(id: string): IconComponent | undefined {
  return PROVIDER_ICONS[id]
}

/**
 * 单色图标用 currentColor 填充，需要跟随文字色。
 * 否则它们在浅色主题下会渲染成纯黑，比彩色标更抢眼。
 *
 * z.ai 的 Z 形标本身就是黑色品牌标，也归入此类。
 */
export const MONO_PROVIDERS = new Set(['glm', 'openai', 'moonshot'])
