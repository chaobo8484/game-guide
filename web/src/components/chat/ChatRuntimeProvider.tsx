/**
 * assistant-ui 运行时配置。
 *
 * 使用 LocalRuntime + 一个消费 /api/chat SSE 流的 adapter。
 *
 * 为什么走服务端：LLM 的 API key 不能下发到前端。
 * BYOK 模式下 key 通过请求头传给服务端，只在本次请求内使用。
 */

import { AssistantRuntimeProvider, useLocalRuntime } from '@assistant-ui/react'
import type { ChatModelAdapter, ThreadMessage } from '@assistant-ui/react'
import type { ReactNode } from 'react'
import { getByokHeaders } from '@/lib/llm-config'

/** 把 assistant-ui 的消息格式转成后端能吃的格式 */
function toApiMessages(messages: readonly ThreadMessage[]) {
  return messages.map((m) => ({
    role: m.role,
    content: m.content
      .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
      .map((p) => p.text)
      .join(''),
  }))
}

/** 后端推送的事件类型，与 api/src/llm/chat.ts 的 ChatEvent 对应 */
type ChatEvent =
  | { type: 'text'; text: string }
  | { type: 'reasoning'; text: string }
  | { type: 'tool_start'; name: string; args: string }
  | { type: 'tool_end'; name: string; ok: boolean; summary: string }
  | { type: 'done'; usage?: { promptTokens: number; completionTokens: number } }
  | { type: 'error'; message: string }

const apiAdapter: ChatModelAdapter = {
  async *run({ messages, abortSignal }) {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...getByokHeaders(),
      },
      body: JSON.stringify({ messages: toApiMessages(messages) }),
      signal: abortSignal,
    })

    if (!res.ok || !res.body) {
      const detail = await res.text().catch(() => '')
      let msg = detail.slice(0, 300)
      try {
        const parsed = JSON.parse(detail) as { error?: string; hint?: string }
        msg = [parsed.error, parsed.hint].filter(Boolean).join('\n')
      } catch {
        /* 不是 JSON，用原文 */
      }
      yield { content: [{ type: 'text', text: `请求失败（${res.status}）\n${msg}` }] }
      return
    }

    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let text = ''

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })

      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''

      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('data:')) continue
        const payload = trimmed.slice(5).trim()
        if (!payload || payload === '[DONE]') continue

        let event: ChatEvent
        try {
          event = JSON.parse(payload) as ChatEvent
        } catch {
          continue
        }

        if (event.type === 'text') {
          text += event.text
          yield { content: [{ type: 'text', text }] }
        } else if (event.type === 'error') {
          text += `\n\n⚠️ ${event.message}`
          yield { content: [{ type: 'text', text }] }
        }
        // tool_start / tool_end / reasoning 目前不展示，
        // 后续可以用 assistant-ui 的 tool UI 渲染
      }
    }
  },
}

export function ChatRuntimeProvider({ children }: { children: ReactNode }) {
  const runtime = useLocalRuntime(apiAdapter)
  return <AssistantRuntimeProvider runtime={runtime}>{children}</AssistantRuntimeProvider>
}
