/**
 * LLM 配置解析。
 *
 * 两种模式：
 *   1. 服务端配置（默认）：用环境变量里的 key，所有用户共享
 *   2. BYOK：前端传自己的 key，只在本次请求内使用，不落盘、不记录
 *
 * 模型名和 baseUrl 独立于 key：即使用服务端额度，
 * 用户选择的模型也应该生效。
 */

import { PRESETS } from './provider.ts'
import type { ProviderConfig } from './provider.ts'

/** 前端通过请求头传入的凭证与偏好 */
export interface RequestCredentials {
  apiKey?: string
  baseUrl?: string
  model?: string
}

/**
 * 解析出本次请求要用的 provider 配置。
 *
 * 优先级：
 *   key:  BYOK > 服务端环境变量
 *   model / baseUrl: 请求头 > 环境变量 > 预设默认
 *
 * 两者都没有 key 时返回 null，由调用方决定如何提示。
 */
export function resolveProvider(creds: RequestCredentials): ProviderConfig | null {
  // 1. 确定 key
  const byokKey = creds.apiKey?.trim()
  const serverKey = process.env.GLM_API_KEY

  if (!byokKey && !serverKey) return null

  const apiKey = byokKey || serverKey!

  // 2. 确定 baseUrl
  //
  // BYOK 时**必须**用请求头里的 baseUrl。
  // 如果缺了就说明前端有 bug（没带地址），此时绝不能回退到智谱默认地址——
  // 那会把用户的 DeepSeek key 发给智谱，既调不通，也等于泄露给第三方。
  // 宁可报错让问题暴露出来。
  if (byokKey && !creds.baseUrl) {
    throw new Error(
      'BYOK 缺少 baseUrl：无法确定该把 key 发往哪个服务商。' +
        '这通常是前端没有传 x-llm-base-url。',
    )
  }

  const baseUrl =
    (byokKey ? creds.baseUrl : undefined) ||
    process.env.GLM_BASE_URL ||
    PRESETS.glm.baseUrl

  // 3. 确定 model
  //
  // BYOK 时若没传模型，不能套用智谱的默认模型（glm-4.7-flash），
  // 那个名字在 DeepSeek/OpenAI 上都不存在。留空由服务商报错更诚实。
  const model =
    creds.model?.trim() || (byokKey ? '' : process.env.GLM_MODEL || PRESETS.glm.model)

  if (byokKey && !model) {
    throw new Error('BYOK 缺少 model：不知道用哪个模型。')
  }

  return {
    name: byokKey ? 'byok' : 'server',
    baseUrl: baseUrl!,
    apiKey,
    model,
  }
}

/** 从请求头里读凭证与偏好 */
export function readCredentials(headers: Headers): RequestCredentials {
  return {
    apiKey: headers.get('x-llm-api-key')?.trim() || undefined,
    baseUrl: headers.get('x-llm-base-url')?.trim() || undefined,
    model: headers.get('x-llm-model')?.trim() || undefined,
  }
}
