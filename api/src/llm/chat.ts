/**
 * 对话编排：带工具调用的多轮循环。
 *
 * 流程：
 *   用户提问 → 模型决定是否调工具
 *     → 有工具调用：执行 → 结果回灌 → 再问模型（最多 N 轮）
 *     → 无工具调用：输出最终答案
 *
 * 这个循环就是 agent 的本质。限制轮数防止模型陷入死循环。
 */

import type { ChatMessage, ProviderConfig, StreamDelta } from './provider.ts'
import { LlmError, streamChat } from './provider.ts'
import { TOOL_DEFINITIONS, runTool } from './tools.ts'

/** 系统提示词。写清楚"能用工具就查，别猜"。 */
const SYSTEM_PROMPT = `你是《鸣潮》的出装推荐助手。

规则：
1. 涉及角色面板、武器攻击力、武器对比时，**必须调用工具查询**，不要凭记忆回答。
2. 工具返回的是精确数值，直接引用，不要自己重新计算。
3. 回答用中文，简洁具体。给出数字时说明单位（如"攻击 588"）。
4. 如果用户没说角色 ID，先用 list_roles 找到对应角色。
5. 不确定的信息直接说不确定，不要编造。
6. 当前数据仅覆盖基础数值，武器特效、声骸套装、元素反应等尚未接入，
   涉及这些内容时说明"暂未支持"。`

export interface ChatRequest {
  messages: { role: string; content: string }[]
}

/** 输出事件，供 SSE 推给前端 */
export type ChatEvent =
  | { type: 'text'; text: string }
  | { type: 'reasoning'; text: string }
  | { type: 'tool_start'; name: string; args: string }
  | { type: 'tool_end'; name: string; ok: boolean; summary: string }
  | { type: 'done'; usage?: { promptTokens: number; completionTokens: number } }
  | { type: 'error'; message: string }

/** 最大工具调用轮数，防止死循环 */
const MAX_TOOL_ROUNDS = 4

/**
 * 执行一轮完整对话，产出流式事件。
 */
export async function* chat(
  config: ProviderConfig,
  req: ChatRequest,
  signal?: AbortSignal,
): AsyncGenerator<ChatEvent> {
  const messages: ChatMessage[] = [
    { role: 'system', content: SYSTEM_PROMPT },
    ...req.messages
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content })),
  ]

  let totalUsage = { promptTokens: 0, completionTokens: 0 }

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    let result
    try {
      const gen = streamChat(config, messages, {
        tools: TOOL_DEFINITIONS,
        signal,
      })

      // 消费流，把文本/思考实时转发出去
      while (true) {
        const { done, value } = await gen.next()
        if (done) {
          result = value
          break
        }
        const delta: StreamDelta = value
        if (delta.content) yield { type: 'text', text: delta.content }
        if (delta.reasoning) yield { type: 'reasoning', text: delta.reasoning }
      }
    } catch (err) {
      if (err instanceof LlmError) {
        yield { type: 'error', message: err.message }
        return
      }
      yield { type: 'error', message: String(err) }
      return
    }

    if (result.usage) {
      totalUsage.promptTokens += result.usage.promptTokens
      totalUsage.completionTokens += result.usage.completionTokens
    }

    // 没有工具调用 → 这就是最终答案
    if (!result.toolCalls.length) {
      yield { type: 'done', usage: totalUsage }
      return
    }

    // 有工具调用：把 assistant 的意图和工具结果都追加进历史
    messages.push({
      role: 'assistant',
      content: result.content || null,
      tool_calls: result.toolCalls,
    })

    for (const call of result.toolCalls) {
      yield { type: 'tool_start', name: call.function.name, args: call.function.arguments }

      const outcome = await runTool(call.function.name, call.function.arguments)

      const summary = outcome.ok
        ? summarize(outcome.data)
        : (outcome.error ?? '未知错误')

      yield { type: 'tool_end', name: call.function.name, ok: outcome.ok, summary }

      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        content: JSON.stringify(outcome.ok ? outcome.data : { error: outcome.error }),
      })
    }
    // 继续下一轮，让模型基于工具结果作答
  }

  yield { type: 'error', message: `工具调用超过 ${MAX_TOOL_ROUNDS} 轮，已中止` }
}

/** 给前端展示用的简短摘要 */
function summarize(data: unknown): string {
  if (data == null) return '无数据'
  if (typeof data === 'object') {
    const obj = data as Record<string, unknown>
    if ('conclusion' in obj) return String(obj.conclusion)
    if ('count' in obj) return `${obj.count} 条结果`
    if ('stats' in obj) return '已获取面板'
  }
  return '完成'
}
