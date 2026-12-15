/**
 * 模型选择器。
 *
 * 这里不用 assistant-ui 的 `ModelSelector`，原因：
 * 它内部是 cmdk + ModelContext + 受控/非受控双状态，和我们"localStorage
 * 是唯一真相源"的模型互相触发，选一次模型就会陷入
 * 「写盘 → 注册 → 读回 → 再写盘」的无限循环，页面直接卡死。
 *
 * 改成一个直白的 Popover + 按钮列表：
 *   读：settings 从 localStorage 来
 *   写：点击只调 saveLlmSettings，广播后重读
 * 单向数据流，没有中间态，不可能成环。
 *
 * 显示规则（用户要求）：
 *   - 只显示 `selectedModels` 里的模型
 *   - 没勾选的不显示
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { CheckIcon, ChevronDownIcon, SettingsIcon } from 'lucide-react'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { LlmSettingsDialog } from '@/components/chat/LlmSettingsDialog'
import { cn } from '@/lib/utils'
import {
  LLM_SETTINGS_EVENT,
  PROVIDER_BASE_URL,
  currentApiKey,
  loadLlmSettings,
  saveLlmSettings,
} from '@/lib/llm-config'
import { useAvailableModels } from '@/lib/use-available-models'

export function ComposerModelSelector() {
  const [settings, setSettings] = useState(loadLlmSettings)
  const [open, setOpen] = useState(false)
  // 设置对话框的开关放在这一层，不能放在 PopoverContent 里面。
  // 因为 Popover 一关就卸载其内容，放在里面的 Dialog 会跟着消失——
  // 表现为"点模型设置，弹窗闪一下就没了"。
  const [settingsOpen, setSettingsOpen] = useState(false)

  // 只取当前提供商自己的 key，不会串到别家
  const apiKey = currentApiKey(settings)
  const baseUrl =
    settings.provider === 'custom'
      ? settings.baseUrl
      : (PROVIDER_BASE_URL[settings.provider] ?? '')

  const { models, status } = useAvailableModels(baseUrl, apiKey)

  // 任何写盘都会广播，这里重读一次即可。单向，不会回写。
  useEffect(() => {
    const sync = () => setSettings(loadLlmSettings())
    window.addEventListener(LLM_SETTINGS_EVENT, sync)
    return () => window.removeEventListener(LLM_SETTINGS_EVENT, sync)
  }, [])

  const hasKey = Boolean(apiKey.trim())
  const model = settings.model

  /**
   * 下拉里显示什么。
   *
   * 有 key 且勾选过：只显示勾选的那些。
   * 有 key 但没勾选：显示当前模型一个（避免空列表）。
   * 没 key：空。服务端不提供共享额度，没 key 就用不了对话。
   */
  const items = useMemo(() => {
    if (!hasKey) return []

    const picked = models.filter((m) => settings.selectedModels.includes(m.id))
    if (picked.length > 0) return picked.map((m) => ({ id: m.id, label: m.label }))

    // 没勾选：只放当前模型
    const hit = models.find((m) => m.id === model)
    if (hit) return [{ id: hit.id, label: hit.label }]
    if (model) return [{ id: model, label: model }]
    return []
  }, [hasKey, models, settings.selectedModels, model])

  /** 当前显示的模型名 */
  const currentLabel = useMemo(() => {
    if (!hasKey) return '未配置模型'
    const hit = models.find((m) => m.id === model)
    if (hit) return hit.label
    if (model) return model
    if (status === 'loading') return '正在获取…'
    if (status === 'error') return '获取失败'
    return '选择模型'
  }, [hasKey, models, model, status])

  const pick = useCallback((id: string) => {
    // 只写盘。广播会让上面的 sync 重读，显示自然更新。
    saveLlmSettings({ ...loadLlmSettings(), model: id })
    setOpen(false)
  }, [])

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <button
              type="button"
              className={cn(
                'text-muted-foreground hover:bg-accent hover:text-foreground',
                'flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs transition-colors',
              )}
            >
              <span className="max-w-[10rem] truncate">{currentLabel}</span>
              <ChevronDownIcon className="size-3" />
            </button>
          }
        />

        <PopoverContent align="start" className="w-60 gap-0 p-1.5">
          {items.length === 0 ? (
            <p className="text-muted-foreground px-2.5 py-3 text-center text-xs">
              {!hasKey
                ? '先在「模型设置」里填入 API Key'
                : status === 'loading'
                  ? '正在获取模型…'
                  : status === 'error'
                    ? '获取模型失败'
                    : '还没有勾选任何模型'}
            </p>
          ) : (
            <ul>
              {items.map((m) => {
                const active = m.id === model
                return (
                  <li key={m.id}>
                    <button
                      type="button"
                      onClick={() => pick(m.id)}
                      className={cn(
                        'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors',
                        active
                          ? 'text-foreground bg-accent font-medium'
                          : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate">{m.label}</span>
                      {active && <CheckIcon className="text-brand size-3.5 shrink-0" />}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}

          {/* 底部入口：关掉下拉，打开设置对话框 */}
          <div className="border-border mt-1 border-t pt-1">
            <ModelSettingsEntry
              onOpenSettings={() => {
                setOpen(false)
                setSettingsOpen(true)
              }}
            />
          </div>
        </PopoverContent>
      </Popover>

      {/* 对话框挂在 Popover 外面，这样关下拉不会把它一起卸载 */}
      <LlmSettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        showTrigger={false}
      />
    </>
  )
}

/** 「模型设置」按钮本身。对话框由父级渲染，这里只负责触发。 */
function ModelSettingsEntry({ onOpenSettings }: { onOpenSettings: () => void }) {
  const [hasKey, setHasKey] = useState(() => Boolean(currentApiKey(loadLlmSettings())))

  // 配置变化后刷新圆点（用户可能刚在对话框里填了 key）
  useEffect(() => {
    const sync = () => setHasKey(Boolean(currentApiKey(loadLlmSettings())))
    window.addEventListener(LLM_SETTINGS_EVENT, sync)
    return () => window.removeEventListener(LLM_SETTINGS_EVENT, sync)
  }, [])

  return (
    <button
      type="button"
      onClick={onOpenSettings}
      className={cn(
        'text-muted-foreground hover:bg-accent hover:text-foreground',
        'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors',
      )}
    >
      <SettingsIcon className="size-3.5" />
      <span className="flex-1">模型设置</span>
      {hasKey && <span className="bg-brand size-1.5 rounded-full" />}
    </button>
  )
}
