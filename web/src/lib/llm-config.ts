/**
 * BYOK（Bring Your Own Key）配置。
 *
 * key 存在 localStorage，只在请求时通过请求头传给服务端，
 * 服务端用完即弃，不落盘、不记日志。
 *
 * 为什么不用 cookie：cookie 会随所有同域请求自动发送，
 * 泄漏面比显式请求头大得多。
 */

const STORAGE_KEY = 'game-guide:llm'

/**
 * 旧版本的存储键。
 *
 * 项目从 game-forward 改名为 game-guide，键名跟着变了。
 * 如果不迁移，用户已配好的 API key 会凭空消失（看起来像"配置丢了"）。
 * 首次读取时若发现新键不存在、旧键存在，就把旧数据搬过来。
 */
const LEGACY_STORAGE_KEY = 'game-forward:llm'

/**
 * 配置变更事件名。
 *
 * 为什么需要它：`storage` 事件只在**其它标签页**触发，
 * 同页内改了 localStorage 不会通知任何人。
 * 而模型选择器（composer）和设置面板是同一页的两个组件，
 * 设置面板改了勾选的模型后，选择器必须立刻跟着变。
 */
export const LLM_SETTINGS_EVENT = 'game-guide:llm-changed'

/**
 * 预设提供商的 baseUrl。
 *
 * 前端和后端都要用：前端拉模型列表、后端发对话请求。
 * 放在这里作为唯一来源，避免两边各写一份写歪。
 */
export const PROVIDER_BASE_URL: Record<string, string> = {
  glm: 'https://open.bigmodel.cn/api/paas/v4',
  deepseek: 'https://api.deepseek.com/v1',
  openai: 'https://api.openai.com/v1',
  moonshot: 'https://api.moonshot.cn/v1',
}

export interface LlmSettings {
  /**
   * 当前使用的提供商 id（glm / deepseek / openai / moonshot / custom）。
   *
   * 必须显式存，不能只靠 baseUrl 反查——用户可能给两个提供商填了
   * 相同的 baseUrl（比如都走某个中转站），反查就分不清了。
   */
  provider: string
  /**
   * 每个提供商各自的 API key。
   *
   * 为什么按提供商分开存：key 是各家的凭证，互不通用。
   * 早期版本只存一个 `apiKey`，结果配置了智谱的 key 后切到 DeepSeek，
   * 那个 key 还留在配置里，就被发给了 DeepSeek —— 既调不通，也等于
   * 把智谱的 key 泄露给了另一家。
   *
   * 键是提供商 id，值是 key。空字符串表示"这家没配 key"。
   */
  apiKeys: Record<string, string>
  /** 自定义 base_url（仅 custom 提供商用；预设提供商由代码内置） */
  baseUrl: string
  /**
   * 当前实际使用的模型。
   *
   * 它是 `selectedModels` 里的一个（或自定义手填的名字）。
   * 真正发给服务端的只有这一个——模型是单选生效的。
   */
  model: string
  /**
   * 用户在「模型设置」里勾选的模型集合。
   *
   * 用途：composer 的模型选择器只展示这些，避免几十个模型全塞进去。
   * 这只是"收藏"，不影响请求——请求只用 `model`。
   */
  selectedModels: string[]
}

const EMPTY: LlmSettings = {
  provider: 'glm',
  apiKeys: {},
  baseUrl: '',
  model: '',
  selectedModels: [],
}

export function loadLlmSettings(): LlmSettings {
  try {
    // 先读新键；没有就尝试旧键（改名前的 game-forward:llm）。
    // 读到旧键就顺手写进新键，之后只走新键。
    let raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      const legacyRaw = localStorage.getItem(LEGACY_STORAGE_KEY)
      if (legacyRaw) {
        raw = legacyRaw
        localStorage.setItem(STORAGE_KEY, legacyRaw)
        localStorage.removeItem(LEGACY_STORAGE_KEY)
      }
    }
    if (!raw) return EMPTY
    const parsed = JSON.parse(raw) as Partial<LlmSettings> & {
      // 旧版本字段，用于迁移
      apiKey?: string
    }

    // 迁移：老数据只有一个 apiKey，归属到当时的 provider。
    // 迁移后立刻丢弃旧字段，避免下次又被读进来。
    const legacyKey = typeof parsed.apiKey === 'string' ? parsed.apiKey : ''
    const provider = parsed.provider || 'glm'

    const apiKeys: Record<string, string> = {}
    if (parsed.apiKeys && typeof parsed.apiKeys === 'object') {
      for (const [k, v] of Object.entries(parsed.apiKeys)) {
        if (typeof v === 'string' && v) apiKeys[k] = v
      }
    }
    // 旧数据里的 key 归给当时记录的 provider
    if (!Object.keys(apiKeys).length && legacyKey) {
      apiKeys[provider] = legacyKey
    }

    return {
      provider,
      apiKeys,
      baseUrl: parsed.baseUrl ?? '',
      model: parsed.model ?? '',
      // 旧数据没有这个字段，回退成空数组；
      // 同时过滤掉非字符串，避免脏数据让渲染崩掉
      selectedModels: Array.isArray(parsed.selectedModels)
        ? parsed.selectedModels.filter((m): m is string => typeof m === 'string')
        : [],
    }
  } catch {
    return EMPTY
  }
}

export function saveLlmSettings(settings: LlmSettings): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  // 同页广播：composer 的选择器要立刻反映设置面板里的改动
  window.dispatchEvent(new CustomEvent(LLM_SETTINGS_EVENT))
}

export function clearLlmSettings(): void {
  localStorage.removeItem(STORAGE_KEY)
  window.dispatchEvent(new CustomEvent(LLM_SETTINGS_EVENT))
}

/** 取当前提供商的 key */
export function currentApiKey(settings: LlmSettings): string {
  return settings.apiKeys[settings.provider]?.trim() ?? ''
}

/**
 * 生成要附加到请求上的头。
 *
 * 只发送**当前提供商自己的** key。切到另一家时，不会把上一家的 key 带过去。
 *
 * baseUrl 总是发：服务端需要知道把 key 发到哪家。
 * 不带的话后端只能回退到智谱默认地址，等于把 DeepSeek 的 key 发给智谱。
 */
export function getByokHeaders(): Record<string, string> {
  const settings = loadLlmSettings()
  const apiKey = currentApiKey(settings)
  const headers: Record<string, string> = {}

  if (apiKey) headers['x-llm-api-key'] = apiKey

  const baseUrl =
    settings.provider === 'custom'
      ? settings.baseUrl.trim()
      : (PROVIDER_BASE_URL[settings.provider] ?? '')
  if (baseUrl) headers['x-llm-base-url'] = baseUrl

  if (settings.model) headers['x-llm-model'] = settings.model.trim()

  return headers
}
