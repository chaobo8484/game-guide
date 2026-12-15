/**
 * LLM Provider 抽象层。
 *
 * 所有服务商共用同一套代码，只靠 base_url + model + api_key 三个字段区分。
 *
 * 它们都兼容 OpenAI Chat Completions 规范，所以不需要写多套实现。
 */

/** OpenAI 兼容的聊天消息 */
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  /** tool 角色专用：对应哪次工具调用 */
  tool_call_id?: string
  /** assistant 角色专用：模型发起的工具调用 */
  tool_calls?: ToolCall[]
}

export interface ToolCall {
  id: string
  type: 'function'
  function: {
    name: string
    /** JSON 字符串 */
    arguments: string
  }
}

/** 工具定义（OpenAI function calling schema） */
export interface ToolDefinition {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: {
      type: 'object'
      properties: Record<string, unknown>
      required?: string[]
    }
  }
}

export interface ProviderConfig {
  /** 服务商标识，仅用于日志 */
  name: string
  baseUrl: string
  apiKey: string
  model: string
  /** 是否启用思考模式（GLM 专有，其他服务商忽略） */
  thinking?: boolean
}

/** 预置的服务商配置 */
export const PRESETS = {
  /** 智谱 GLM */
  glm: {
    name: 'glm',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4.7-flash',
  },
  /** OpenAI 官方 */
  openai: {
    name: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  },
} as const

/** 流式响应的单个增量 */
export interface StreamDelta {
  /** 文本增量 */
  content?: string
  /** 思考过程增量（GLM 的 reasoning_content） */
  reasoning?: string
  /** 工具调用增量（流式时是拼接的片段） */
  toolCall?: {
    index: number
    id?: string
    name?: string
    argumentsDelta?: string
  }
}

export interface StreamResult {
  content: string
  toolCalls: ToolCall[]
  usage?: {
    promptTokens: number
    completionTokens: number
  }
}

/**
 * 调用 OpenAI 兼容的流式接口。
 *
 * 为什么用流式：对话体验需要逐字输出，且 GLM 免费额度下
 * 非流式容易超时。
 */
export async function* streamChat(
  config: ProviderConfig,
  messages: ChatMessage[],
  options: {
    tools?: ToolDefinition[]
    temperature?: number
    signal?: AbortSignal
  } = {},
): AsyncGenerator<StreamDelta, StreamResult> {
  const body: Record<string, unknown> = {
    model: config.model,
    messages,
    stream: true,
    temperature: options.temperature ?? 0.7,
  }
  if (options.tools?.length) {
    body.tools = options.tools
    body.tool_choice = 'auto'
  }
  // GLM 的思考模式开关；其他服务商不认识这个字段会被忽略
  if (config.thinking !== undefined) {
    body.thinking = { type: config.thinking ? 'enabled' : 'disabled' }
  }

  const res = await fetch(`${config.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify(body),
    signal: options.signal,
  })

  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new LlmError(res.status, detail.slice(0, 500))
  }
  if (!res.body) {
    throw new LlmError(-1, '响应没有 body')
  }

  let content = ''
  const toolCallMap = new Map<number, { id: string; name: string; args: string }>()
  let usage: StreamResult['usage']

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })

    // SSE 按行切分，保留最后不完整的一行
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''

    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed || !trimmed.startsWith('data:')) continue
      const payload = trimmed.slice(5).trim()
      if (payload === '[DONE]') continue

      let json: any
      try {
        json = JSON.parse(payload)
      } catch {
        continue // 忽略不完整/异常的行
      }

      if (json.usage) {
        usage = {
          promptTokens: json.usage.prompt_tokens ?? 0,
          completionTokens: json.usage.completion_tokens ?? 0,
        }
      }

      const choice = json.choices?.[0]
      if (!choice) continue
      const delta = choice.delta ?? {}

      // 思考过程（GLM 的 reasoning_content）
      if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
        yield { reasoning: delta.reasoning_content }
      }

      // 正文
      if (typeof delta.content === 'string' && delta.content) {
        content += delta.content
        yield { content: delta.content }
      }

      // 工具调用（流式时按 index 拼接）
      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          const idx = tc.index ?? 0
          const acc = toolCallMap.get(idx) ?? { id: '', name: '', args: '' }
          if (tc.id) acc.id = tc.id
          if (tc.function?.name) acc.name = tc.function.name
          if (tc.function?.arguments) acc.args += tc.function.arguments
          toolCallMap.set(idx, acc)

          yield {
            toolCall: {
              index: idx,
              id: tc.id,
              name: tc.function?.name,
              argumentsDelta: tc.function?.arguments,
            },
          }
        }
      }
    }
  }

  const toolCalls: ToolCall[] = [...toolCallMap.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, v]) => ({
      id: v.id || `call_${Math.random().toString(36).slice(2, 10)}`,
      type: 'function' as const,
      function: { name: v.name, arguments: v.args || '{}' },
    }))

  return { content, toolCalls, usage }
}

export class LlmError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(`LLM 请求失败（${status}）：${message}`)
    this.name = 'LlmError'
    this.status = status
  }
}

/** 服务商返回的单个模型 */
export interface ModelInfo {
  /** 传给 API 的模型名 */
  id: string
  /** 展示名，缺省时用 id */
  label: string
}

/**
 * 拉取某个服务商当前 key 可用的模型列表。
 *
 * 走 OpenAI 兼容的 `GET /models`，主流服务商都实现了：
 * 智谱、DeepSeek、OpenAI、Moonshot、以及绝大多数中转站。
 *
 * 只做一次轻量探测，不缓存：用户换 key 后应该立刻看到新列表。
 * 调用方负责超时控制，这里透传 signal。
 */
export async function listModels(
  baseUrl: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<ModelInfo[]> {
  // 去掉末尾斜杠，避免拼出 //models
  const url = `${baseUrl.replace(/\/+$/, '')}/models`

  const res = await fetch(url, {
    method: 'GET',
    headers: { authorization: `Bearer ${apiKey}` },
    signal,
  })

  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new LlmError(res.status, detail.slice(0, 500))
  }

  const json = (await res.json()) as unknown

  // 标准形态是 { data: [{ id, ... }] }，
  // 但少数中转站直接返回数组，两种都兼容。
  const raw = Array.isArray(json)
    ? json
    : Array.isArray((json as { data?: unknown })?.data)
      ? ((json as { data: unknown[] }).data)
      : []

  const models: ModelInfo[] = []
  const seen = new Set<string>()

  for (const item of raw) {
    const id =
      typeof item === 'string'
        ? item
        : typeof (item as { id?: unknown })?.id === 'string'
          ? (item as { id: string }).id
          : ''
    if (!id || seen.has(id)) continue
    seen.add(id)
    models.push({ id, label: id })
  }

  // 按字母序，便于用户查找；大小写不敏感
  models.sort((a, b) => a.id.localeCompare(b.id, 'en', { sensitivity: 'base' }))
  return models
}
