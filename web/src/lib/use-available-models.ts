/**
 * 从服务商拉取可用模型列表。
 *
 * 设计要点：
 *
 * 1. **只认 key**。没有 key 就没有列表——这正是需求："只有输入了完整
 *    API key 后才自动获取当前 API 中有哪些可用模型"。不预置任何默认模型。
 *
 * 2. **结果缓存到 sessionStorage**。设置弹窗和 Composer 的模型选择器都要用
 *    这份列表，各自请求一遍既慢又浪费额度。缓存的键包含 baseUrl + key 的
 *    指纹（不存明文 key），换 key 自然失效。
 *
 * 3. **不吞错误**。调用方要能区分"还在加载""拉取失败""确实没有模型"
 *    三种状态，否则界面无法给出有用的提示。
 */

import { useCallback, useEffect, useRef, useState } from 'react'

export interface ModelInfo {
  /** 传给 API 的模型名 */
  id: string
  /** 展示名 */
  label: string
}

export type ModelsStatus = 'idle' | 'loading' | 'ready' | 'error'

const CACHE_PREFIX = 'game-forward:models:'

/**
 * 缓存键。
 *
 * 不直接拼 apiKey——sessionStorage 虽然只在当前标签页，但没必要存明文。
 * 用长度 + 首尾字符 + baseUrl 做指纹，换 key 时几乎必然不同。
 */
function cacheKey(baseUrl: string, apiKey: string): string {
  const fp =
    apiKey.length > 8
      ? `${apiKey.length}:${apiKey.slice(0, 4)}:${apiKey.slice(-4)}`
      : `${apiKey.length}`
  return `${CACHE_PREFIX}${baseUrl}::${fp}`
}

function readCache(baseUrl: string, apiKey: string): ModelInfo[] | null {
  try {
    const raw = sessionStorage.getItem(cacheKey(baseUrl, apiKey))
    if (!raw) return null
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return null
    return parsed as ModelInfo[]
  } catch {
    return null
  }
}

function writeCache(baseUrl: string, apiKey: string, models: ModelInfo[]): void {
  try {
    sessionStorage.setItem(cacheKey(baseUrl, apiKey), JSON.stringify(models))
  } catch {
    /* 隐私模式或超额，忽略即可，不影响功能 */
  }
}

/** 清掉所有模型缓存（换 key 或手动刷新时用） */
export function clearModelsCache(): void {
  try {
    for (const k of Object.keys(sessionStorage)) {
      if (k.startsWith(CACHE_PREFIX)) sessionStorage.removeItem(k)
    }
  } catch {
    /* ignore */
  }
}

export interface UseAvailableModelsResult {
  models: ModelInfo[]
  status: ModelsStatus
  error: string | null
  /** 手动重新拉取（跳过缓存） */
  refresh: () => void
}

/**
 * 拉取某个 key 可用的模型。
 *
 * `enabled` 为 false 时不发请求（例如弹窗没打开），
 * 但已有缓存仍会立即返回，避免打开面板时闪一下空白。
 */
export function useAvailableModels(
  baseUrl: string,
  apiKey: string,
  enabled = true,
): UseAvailableModelsResult {
  const [models, setModels] = useState<ModelInfo[]>([])
  const [status, setStatus] = useState<ModelsStatus>('idle')
  const [error, setError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)

  // 记录本次请求对应的参数，用于在 effect 清理时判断是否已过期
  const requestId = useRef(0)

  const refresh = useCallback(() => {
    // 跳过缓存：先删掉，再触发重新请求
    if (baseUrl && apiKey) {
      try {
        sessionStorage.removeItem(cacheKey(baseUrl, apiKey))
      } catch {
        /* ignore */
      }
    }
    setNonce((n) => n + 1)
  }, [baseUrl, apiKey])

  useEffect(() => {
    const key = apiKey.trim()
    const url = baseUrl.trim()

    // 没有 key：回到初始态。这是"没填 key 就不该有模型列表"的核心保证。
    if (!key || !url) {
      // 函数式更新：数组本来就空时返回同一个引用，
      // 避免每次 effect 都造新数组让下游 useMemo 白算一遍
      setModels((prev) => (prev.length === 0 ? prev : []))
      setStatus('idle')
      setError(null)
      return
    }

    // 有缓存：先用缓存渲染，同时不再发请求（除非用户手动 refresh）
    const cached = readCache(url, key)
    if (cached) {
      setModels((prev) => (prev === cached ? prev : cached))
      setStatus('ready')
      setError(null)
      return
    }

    if (!enabled) {
      setStatus('idle')
      return
    }

    const id = ++requestId.current
    const controller = new AbortController()

    setStatus('loading')
    setError(null)

    // 300ms 防抖：用户逐字输入/粘贴 key 时不要每敲一个字符就请求
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/llm/models', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          // key 放 body 不放 URL：URL 会进浏览器历史和访问日志
          body: JSON.stringify({ apiKey: key, baseUrl: url }),
          signal: controller.signal,
        })

        // 已经有更新的请求发出，丢弃这次结果
        if (id !== requestId.current) return

        if (!res.ok) {
          const detail = (await res.json().catch(() => null)) as
            | { hint?: string; error?: string }
            | null
          throw new Error(
            detail?.hint ?? detail?.error ?? `HTTP ${res.status}`,
          )
        }

        const data = (await res.json()) as { models?: ModelInfo[] }
        const list = data.models ?? []

        if (id !== requestId.current) return
        setModels(list)
        setStatus('ready')
        writeCache(url, key, list)
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return
        if (id !== requestId.current) return
        setModels((prev) => (prev.length === 0 ? prev : []))
        setStatus('error')
        setError(err instanceof Error ? err.message : String(err))
      }
    }, 300)

    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [baseUrl, apiKey, enabled, nonce])

  return { models, status, error, refresh }
}
