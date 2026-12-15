/**
 * LLM 设置面板。
 *
 * 用户在这里配置自己的 API Key（BYOK）。
 * 服务端不提供任何共享额度，没配 key 就用不了对话。
 *
 * 模型列表不预置：填好 key 后从服务商动态拉取该 key 实际可用的模型。
 * 预置列表必然过时，而且用户 key 未必有权限用列表里的模型。
 *
 * 点模型卡片 = 加入 composer 选择器；再点一次移出。
 */

import { useEffect, useMemo, useState } from 'react'
import { CheckIcon, ExternalLinkIcon, KeyIcon, RefreshCwIcon } from 'lucide-react'
import { Button } from '@/components/arc/button/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { getProviderIcon, MONO_PROVIDERS } from '@/components/chat/provider-icons'
import { cn } from '@/lib/utils'
import { loadLlmSettings, saveLlmSettings } from '@/lib/llm-config'
import type { LlmSettings } from '@/lib/llm-config'
import { useAvailableModels } from '@/lib/use-available-models'

/**
 * 预设提供商。
 *
 * 只保留「怎么连上去」的信息（name / consoleUrl / baseUrl），
 * 不预置模型列表——模型由用户 key 实际可用的范围决定，
 * 填好 key 后从服务商动态拉取。
 */
interface ProviderPreset {
  id: string
  name: string
  /** 申请 key 的地址，方便用户点过去 */
  consoleUrl?: string
  baseUrl: string
}

/**
 * 预设提供商。
 *
 * 按英文标识首字母排序：DeepSeek → GLM → Moonshot → OpenAI。
 * 「自定义」是手动兜底项，不属于任何品牌，固定在末尾。
 */
const PROVIDERS: ProviderPreset[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    consoleUrl: 'https://platform.deepseek.com/api_keys',
    baseUrl: 'https://api.deepseek.com/v1',
  },
  {
    id: 'glm',
    name: '智谱 GLM',
    consoleUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
  },
  {
    id: 'moonshot',
    name: '月之暗面 Kimi',
    consoleUrl: 'https://platform.moonshot.cn/console/api-keys',
    baseUrl: 'https://api.moonshot.cn/v1',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    consoleUrl: 'https://platform.openai.com/api-keys',
    baseUrl: 'https://api.openai.com/v1',
  },
  {
    id: 'custom',
    name: '自定义',
    baseUrl: '',
  },
]

/** 默认提供商。不依赖数组顺序，避免重排后默认值跟着变。 */
const DEFAULT_PROVIDER_ID = 'glm'

/**
 * 「自定义模型」的占位值。
 *
 * 用一个不可能与真实模型重名的字符串，这样：
 *   1. `isCustomModel` 可以通过"不在列表里"自动判定，不需要额外状态
 *   2. 不会像空串那样被"自动选第一个模型"的逻辑覆盖掉
 *
 * 保存到 localStorage 前会转成空串（见自动保存的 effect），
 * 避免这个哨兵值泄漏到请求头里。
 */
const CUSTOM_MODEL_PLACEHOLDER = '__custom__'

/**
 * 提供商品牌图标。
 *
 * 有品牌标的用 lobehub 的 logo；「自定义」没有品牌，
 * 回退到通用钥匙图标。单色标用 text-foreground 跟随文字色，
 * 否则它们在浅色背景上会显得比彩色标更重。
 */
function ProviderIcon({ id, className }: { id: string; className?: string }) {
  const Icon = getProviderIcon(id)
  if (!Icon) {
    return <KeyIcon className={cn('text-muted-foreground size-4', className)} />
  }
  return (
    <Icon
      size={16}
      className={cn(MONO_PROVIDERS.has(id) ? 'text-foreground' : '', className)}
    />
  )
}

export interface LlmSettingsDialogProps {
  /** 受控打开状态。不传则内部自己管理。 */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** 是否渲染默认的触发按钮。作为外部入口时传 false。 */
  showTrigger?: boolean
}

export function LlmSettingsDialog({
  open: controlledOpen,
  onOpenChange,
  showTrigger = true,
}: LlmSettingsDialogProps = {}) {
  const [innerOpen, setInnerOpen] = useState(false)
  const [draft, setDraft] = useState<LlmSettings>(loadLlmSettings)

  const isControlled = controlledOpen !== undefined
  const open = isControlled ? controlledOpen : innerOpen

  /**
   * 当前选中的提供商。
   *
   * 兜底用 DEFAULT_PROVIDER_ID 而不是 PROVIDERS[0]：
   * 数组按字母序排列后，第一个是 DeepSeek 而非默认的智谱，
   * 直接取 [0] 会让"没配过"的用户默认落在 DeepSeek 上。
   */
  const provider = useMemo(
    () =>
      PROVIDERS.find((p) => p.id === draft.provider) ??
      PROVIDERS.find((p) => p.id === DEFAULT_PROVIDER_ID) ??
      PROVIDERS[0],
    [draft.provider],
  )

  /** 当前提供商自己的 key（每家独立，互不影响） */
  const currentKey = draft.apiKeys[draft.provider] ?? ''

  /**
   * 实际请求用的 baseUrl。
   *
   * 预设提供商由代码内置（用户不用填也看不到）；
   * 只有「自定义」才读用户填的值。
   */
  const effectiveBaseUrl = provider.id === 'custom' ? draft.baseUrl : provider.baseUrl

  /**
   * 可用模型列表。
   *
   * 关键点：没有 key 就没有列表，不预置任何默认模型。
   * 弹窗关闭时不发请求（enabled=open），但已有缓存仍会立即显示。
   */
  const {
    models,
    status: modelsStatus,
    error: modelsError,
    refresh: refreshModels,
  } = useAvailableModels(effectiveBaseUrl, currentKey, open)

  const modelsLoading = modelsStatus === 'loading'

  /**
   * 用户是否在用「自定义模型」。
   *
   * 判定方式：当前 model 不在拉到的列表里。
   * 这样不需要额外状态——用户点了卡片就自动不是自定义，
   * 手填了一个列表外的名字就自动是自定义，切换提供商/重新拉取后也会自动修正。
   *
   * 列表为空时（拉取中/失败）不算自定义，此时没有卡片可选，
   * 输入框由各状态的兜底逻辑决定是否显示。
   */
  const isCustomModel =
    models.length > 0 && Boolean(draft.model) && !models.some((m) => m.id === draft.model)

  /**
   * 点击模型卡片：加入 / 移出 composer 的选择器（多选）。
   *
   * 只动 `selectedModels`，不碰 `model`。
   *
   * 为什么不再顺带"设为当前"：用户勾选多个模型时，
   * 每点一次就切换当前使用，会导致勾到第三个时前两个白勾
   * （当前使用跟着跳，选择器里显示的一直在变）。
   *
   * 现在的分工很清晰：
   *   - 这里：决定"选择器里有哪些"
   *   - Composer 的选择器：决定"现在用哪个"
   *
   * 唯一例外：当前模型被移出列表时，得换一个——否则选择器里
   * 会显示一个不在列表中的模型，看起来像没选中任何东西。
   */
  const toggleModel = (id: string) => {
    setDraft((d) => {
      const has = d.selectedModels.includes(id)

      if (has) {
        const next = d.selectedModels.filter((m) => m !== id)
        return {
          ...d,
          selectedModels: next,
          // 只在这种情况下才改当前使用
          model: d.model === id ? (next[0] ?? '') : d.model,
        }
      }

      // 加入列表；当前模型为空时才顺手填上（避免完全没得用）
      return {
        ...d,
        selectedModels: [...d.selectedModels, id],
        model: d.model || id,
      }
    })
  }

  /**
   * 自动保存：任何字段一改就落盘，不需要"保存"按钮。
   *
   * 放在 effect 里而不是每个 onChange 里，是为了保证只有一个写入点：
   * 不管改动来自输入框、提供商切换还是模型选择，都走同一条路径。
   *
   * 不做防抖：对象很小，localStorage 同步写入是微秒级；
   * 防抖反而会引入"输入后立刻关窗导致丢字"的风险。
   *
   * 关键：先比较再写。`draft` 可能因为外部广播被重置成和盘里相同的值，
   * 此时若无条件写盘会再广播一次，和 Composer 的写盘互相触发形成环。
   */
  useEffect(() => {
    const next: LlmSettings = {
      provider: draft.provider,
      apiKeys: draft.apiKeys,
      // 哨兵值不能落盘：它只用于界面判断，不是真实模型名
      model: draft.model === CUSTOM_MODEL_PLACEHOLDER ? '' : draft.model.trim(),
      baseUrl: draft.baseUrl.trim(),
      selectedModels: draft.selectedModels,
    }

    // 与已存内容一致就不写，避免无意义的广播
    const current = loadLlmSettings()
    const sameKeys =
      Object.keys(current.apiKeys).length === Object.keys(next.apiKeys).length &&
      Object.entries(next.apiKeys).every(([k, v]) => current.apiKeys[k] === v)
    const same =
      current.provider === next.provider &&
      sameKeys &&
      current.baseUrl === next.baseUrl &&
      current.model === next.model &&
      current.selectedModels.length === next.selectedModels.length &&
      current.selectedModels.every((m, i) => m === next.selectedModels[i])

    if (!same) saveLlmSettings(next)
  }, [draft])

  /**
   * 拉到模型后自动选中第一个。
   *
   * 否则用户填完 key、列表也出来了，但 model 仍是空，
   * 发消息时服务端不知道用哪个模型。
   *
   * 同时把第一个加进收藏列表——否则 composer 的选择器里空着，
   * 用户看不到任何可选模型。
   *
   * 只在完全没选过时自动填，不覆盖用户已有的选择。
   */
  useEffect(() => {
    if (models.length === 0) return
    setDraft((d) => {
      if (d.model) return d
      const first = models[0].id
      return {
        ...d,
        model: first,
        selectedModels: d.selectedModels.length ? d.selectedModels : [first],
      }
    })
  }, [models])

  const setOpen = (next: boolean) => {
    if (!isControlled) setInnerOpen(next)
    onOpenChange?.(next)
  }

  const handleOpenChange = (next: boolean) => {
    if (next) {
      // 重新打开时从存储读一遍，这样多标签页或其它入口改过的值不会丢
      setDraft(loadLlmSettings())
    }
    setOpen(next)
  }

  const pickProvider = (next: ProviderPreset) => {
    // 切换提供商：只换 provider 字段。
    //
    // key 不用动——它本来就按提供商分开存，切过去看到的是那家自己的 key
    // （没配过就是空）。这正是"智谱的 key 不会跑到 DeepSeek"的保证。
    //
    // 模型和收藏列表清空：不同服务商的模型名不通用，
    // 留着旧名字会让 composer 的选择器显示一堆打不通的模型。
    setDraft((d) => ({
      ...d,
      provider: next.id,
      model: '',
      selectedModels: [],
    }))
  }

  /** 当前提供商有没有配 key（每家独立）。没有 key 就用不了对话。 */
  const hasNoKey = !currentKey.trim()
  const hasKey = !hasNoKey

  /** 「自定义」是唯一需要用户自己填 Base URL 的提供商 */
  const isCustomProvider = provider.id === 'custom'

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {showTrigger && (
        <DialogTrigger
          render={
            <Button variant="ghost" size="sm">
              <span>模型设置</span>
              {hasKey && (
                <span
                  className="bg-brand size-1.5 rounded-full animate-[check-pop_220ms_cubic-bezier(0.34,1.56,0.64,1)_both] motion-reduce:animate-none"
                  title="已配置个人 key"
                />
              )}
            </Button>
          }
        />
      )}

      <DialogContent className="gap-0 p-0 sm:max-w-[720px]">
        <DialogHeader className="border-border border-b px-6 py-4">
          <DialogTitle className="text-lg">模型设置</DialogTitle>
          <DialogDescription>
            填入任意 OpenAI 兼容服务的 key 后，会自动获取该 key 可用的模型列表。
          </DialogDescription>
        </DialogHeader>

        {/*
          固定高度：不同提供商的内容高度不同（有的拉到几十个模型，有的是空状态），
          不锁高度的话切换时整个弹窗会跳动。
          右侧内容超出时内部滚动，弹窗尺寸保持不变。
        */}
        <div className="grid h-[600px] max-h-[calc(100vh-8rem)] grid-cols-[180px_1fr]">
          {/* 左侧：提供商列表 */}
          <nav className="border-border overflow-y-auto border-r p-3">
            <p className="text-muted-foreground mb-2 px-2 text-xs font-medium">提供商</p>
            <ul className="space-y-0.5">
              {PROVIDERS.map((p) => {
                const active = p.id === provider.id
                return (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => pickProvider(p)}
                      className={cn(
                        'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors',
                        active
                          ? 'bg-accent text-foreground font-medium'
                          : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                      )}
                    >
                      <ProviderIcon id={p.id} className="shrink-0" />
                      <span className="flex-1 truncate">{p.name}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </nav>

          {/* 右侧：配置表单。内容超出时内部滚动，弹窗尺寸保持不变 */}
          <div className="min-h-0 space-y-5 overflow-y-auto p-6">
            {/* 当前状态 */}
            <div className="border-border bg-muted/40 flex items-center justify-between rounded-lg border px-4 py-3">
              <div className="flex items-center gap-2 text-sm">
                <ProviderIcon id={provider.id} className="size-4" />
                <span className="font-medium">{provider.name}</span>
                {hasNoKey ? (
                  <span className="text-muted-foreground">· 未配置 key</span>
                ) : (
                  <span className="flex items-center gap-1 text-emerald-600">
                    <span className="size-1.5 rounded-full bg-emerald-500" />
                    已配置 key
                  </span>
                )}
              </div>
              {provider.consoleUrl && (
                <a
                  href={provider.consoleUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-xs transition-colors"
                >
                  获取 key
                  <ExternalLinkIcon className="size-3" />
                </a>
              )}
            </div>

            {/* API Key —— 按提供商独立存储，切走再切回来还在 */}
            <label className="block">
              <span className="text-sm font-medium mb-1.5 block">
                API Key
                <span className="text-muted-foreground ml-1 font-normal">
                  （{provider.name}）
                </span>
              </span>
              <input
                type="password"
                value={currentKey}
                onChange={(e) =>
                  setDraft((d) => ({
                    ...d,
                    apiKeys: { ...d.apiKeys, [d.provider]: e.target.value },
                  }))
                }
                placeholder={`填入 ${provider.name} 的 API Key`}
                className="border-border bg-background focus:border-brand w-full rounded-lg border px-3.5 py-2.5 text-sm outline-none transition-colors"
              />
            </label>

            {/*
              Base URL。
              只有「自定义」才显示——预设提供商的地址是固定的，
              用户不需要看也不需要改，所以整块不渲染。
            */}
            {isCustomProvider && (
              <label className="block">
                <span className="text-sm font-medium mb-1.5 block">Base URL</span>
                <input
                  value={draft.baseUrl}
                  onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
                  placeholder="https://open.bigmodel.cn/api/paas/v4"
                  className="border-border bg-background focus:border-brand w-full rounded-lg border px-3.5 py-2.5 font-mono text-xs outline-none transition-colors"
                />
              </label>
            )}

            {/* 模型：由 key 实际可用的范围决定，不预置列表 */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-sm font-medium">模型</span>
                {!hasNoKey && models.length > 0 && (
                  <div className="flex items-center gap-2">
                    <span className="text-muted-foreground text-xs">
                      {models.length} 个可用
                    </span>
                    <button
                      type="button"
                      onClick={refreshModels}
                      title="重新获取"
                      className="text-muted-foreground hover:text-foreground transition-colors"
                    >
                      <RefreshCwIcon className="size-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {hasNoKey ? (
                /* 没填 key：引导用户先填，而不是给一个必然失效的列表 */
                <div className="border-border text-muted-foreground rounded-lg border border-dashed px-3.5 py-6 text-center text-xs leading-relaxed">
                  填入 API Key 后自动获取可用模型
                </div>
              ) : modelsLoading ? (
                <div className="border-border text-muted-foreground flex items-center justify-center gap-2 rounded-lg border px-3.5 py-6 text-xs">
                  <span className="border-muted-foreground/30 border-t-muted-foreground size-3.5 animate-spin rounded-full border-2 motion-reduce:animate-none" />
                  正在获取可用模型…
                </div>
              ) : modelsError ? (
                <div className="border-destructive/30 bg-destructive/5 rounded-lg border px-3.5 py-3 text-xs leading-relaxed">
                  <div className="flex items-center justify-between">
                    <p className="text-destructive font-medium">获取模型失败</p>
                    <button
                      type="button"
                      onClick={refreshModels}
                      className="text-muted-foreground hover:text-foreground flex items-center gap-1 transition-colors"
                    >
                      <RefreshCwIcon className="size-3" />
                      重试
                    </button>
                  </div>
                  <p className="text-muted-foreground mt-1">{modelsError}</p>
                  <p className="text-muted-foreground mt-1.5">
                    可以直接手填模型名，或检查 key 与 Base URL。
                  </p>
                </div>
              ) : models.length === 0 ? (
                <div>
                  <div className="border-border text-muted-foreground rounded-lg border border-dashed px-3.5 py-4 text-center text-xs">
                    该 key 没有返回任何可用模型
                  </div>
                  {/* 没有列表时也必须能手填，否则用户完全没法选模型 */}
                  <input
                    value={
                      draft.model === CUSTOM_MODEL_PLACEHOLDER ? '' : draft.model
                    }
                    onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                    placeholder="手动输入模型名，如 gpt-4o-mini"
                    className="border-border bg-background focus:border-brand mt-1.5 w-full rounded-lg border px-3.5 py-2 font-mono text-xs outline-none transition-colors"
                  />
                </div>
              ) : (
                /*
                  模型可能很多（OpenAI 有几十个），限高滚动，避免撑破弹窗。
                  点卡片 = 加入 composer 选择器（多选，可同时选中多个）。
                  再点一次已勾选的卡片 = 移出选择器。

                  视觉分工：
                    - 勾：表示"已加入选择器"，所有勾选的都有
                    - 边框高亮：表示"当前正在使用"，只有一个
                  两者独立，因为"选中了哪些"和"现在用哪个"是两件事。
                */
                <div className="grid max-h-[168px] grid-cols-2 gap-2 overflow-y-auto pr-0.5">
                  {models.map((m) => {
                    const active = draft.model === m.id
                    const checked = draft.selectedModels.includes(m.id)
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => toggleModel(m.id)}
                        title={checked ? '从选择器中移除' : '添加到选择器'}
                        className={cn(
                          'flex min-w-0 items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors',
                          active
                            ? 'border-brand bg-brand/5'
                            : checked
                              ? 'border-brand/40 bg-brand/[0.02]'
                              : 'border-border hover:bg-accent',
                        )}
                      >
                        <span
                          className={cn(
                            'min-w-0 flex-1 truncate',
                            active || checked
                              ? 'text-foreground font-medium'
                              : 'text-muted-foreground',
                          )}
                        >
                          {m.label}
                        </span>
                        {checked && <CheckIcon className="text-brand size-4 shrink-0" />}
                      </button>
                    )
                  })}

                  {/*
                    「自定义模型」卡片。
                    点它把 model 置成一个列表里不存在的占位值，
                    从而让 isCustomModel 为 true 并显示输入框。
                    用占位值而不是空串，是因为空串会被"自动选第一个"的 effect 覆盖。
                  */}
                  <button
                    type="button"
                    onClick={() =>
                      setDraft({ ...draft, model: CUSTOM_MODEL_PLACEHOLDER })
                    }
                    className={cn(
                      'flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors',
                      isCustomModel
                        ? 'border-brand bg-brand/5 text-foreground'
                        : 'border-border text-muted-foreground hover:bg-accent',
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate font-medium">
                      自定义模型
                    </span>
                    {isCustomModel && <CheckIcon className="text-brand size-4 shrink-0" />}
                  </button>
                </div>
              )}

              {/*
                手填输入框：只在「自定义模型」时出现。
                拉取失败时也显示（否则用户没法用任何模型）。
              */}
              {!hasNoKey && !modelsLoading && (isCustomModel || modelsError) && (
                <input
                  value={draft.model === CUSTOM_MODEL_PLACEHOLDER ? '' : draft.model}
                  onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                  placeholder="输入模型名，如 gpt-4o-mini"
                  autoFocus
                  className="border-border bg-background focus:border-brand mt-1.5 w-full rounded-lg border px-3.5 py-2 font-mono text-xs outline-none transition-colors"
                />
              )}
            </div>

            <p className="text-muted-foreground bg-muted/50 rounded-lg px-3 py-2 text-xs leading-relaxed">
              key 只存在你的浏览器（localStorage），通过请求头传给服务端，
              用完即弃，不落盘、不记日志。
            </p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
