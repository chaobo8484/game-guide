/**
 * API 服务。
 *
 * 职责：
 *   1. 提供静态数据（角色/武器/曲线）
 *   2. 代理库街区请求（token 不能暴露给前端）
 *   3. 后续：LLM 调用、推荐计算
 */

import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { logger } from 'hono/logger'
import {
  KuroClient,
  KuroError,
  breachLevelsFor,
  computeRoleStats,
  computeWeaponAtk,
  guessServerId,
  maxBreachFor,
  weaponsForRole,
} from '@game-forward/shared'
import { loadGameData } from './data.ts'
import { chat } from './llm/chat.ts'
import { readCredentials, resolveProvider } from './llm/config.ts'
import { LlmError, listModels } from './llm/provider.ts'

const app = new Hono()

app.use('*', logger())
app.use(
  '/api/*',
  cors({
    origin: (origin) => origin ?? '*',
  }),
)

// ---------------------------------------------------------------- 健康检查

app.get('/api/health', async (c) => {
  const data = await loadGameData()
  return c.json({
    ok: true,
    data: {
      generatedAt: data.meta.generatedAt,
      checksum: data.meta.checksum,
      rowCounts: data.meta.rowCounts,
    },
  })
})

// ---------------------------------------------------------------- 静态数据

app.get('/api/roles', async (c) => {
  const { roles } = await loadGameData()
  return c.json(roles)
})

app.get('/api/roles/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const { roles, curves } = await loadGameData()
  const role = roles.find((r) => r.id === id)
  if (!role) return c.json({ error: '角色不存在' }, 404)

  const level = Number(c.req.query('level') ?? 90)
  const breach = c.req.query('breach')
    ? Number(c.req.query('breach'))
    : maxBreachFor(curves, level)

  return c.json({
    role,
    stats: computeRoleStats(role, curves, level, breach),
    breachLevels: breachLevelsFor(curves, level),
    weapons: weaponsForRole(role, (await loadGameData()).weapons).map((w) => ({
      ...w,
      atkAtLevel: computeWeaponAtk(w, curves, level, breach),
    })),
  })
})

app.get('/api/weapons', async (c) => {
  const { weapons } = await loadGameData()
  return c.json(weapons)
})

app.get('/api/meta', async (c) => {
  const { meta } = await loadGameData()
  return c.json(meta)
})

// ---------------------------------------------------------------- 玩家数据

/**
 * 获取玩家的角色列表。
 *
 * POST /api/player/roles
 * body: { token, uid? }
 *
 * token 只在本进程内使用，不落盘、不记录日志。
 */
app.post('/api/player/roles', async (c) => {
  const body = (await c.req.json()) as { token?: string; uid?: string }
  if (!body.token) return c.json({ error: '缺少 token' }, 400)

  const client = new KuroClient({ token: body.token })

  try {
    const accounts = await client.listBoundRoles()
    if (!accounts.length) {
      return c.json({ error: '该账号没有绑定鸣潮角色' }, 404)
    }

    const target = body.uid
      ? accounts.find((a) => a.roleId === body.uid)
      : accounts[0]

    if (!target) return c.json({ error: `找不到 UID ${body.uid}` }, 404)

    const serverId = target.serverId || guessServerId(target.roleId)
    const roleData = await client.getRoleData(target.roleId, serverId)

    return c.json({
      account: target,
      roles: roleData.roleList ?? [],
      showToGuest: roleData.showToGuest,
    })
  } catch (err) {
    if (err instanceof KuroError) {
      return c.json(
        { error: err.message, code: err.code, tokenInvalid: err.isTokenInvalid },
        err.isTokenInvalid ? 401 : 502,
      )
    }
    return c.json({ error: String(err) }, 500)
  }
})

/** 单个角色的详细出装 */
app.post('/api/player/role-detail', async (c) => {
  const body = (await c.req.json()) as { token?: string; uid?: string; charId?: number }
  if (!body.token || !body.uid || !body.charId) {
    return c.json({ error: '缺少 token / uid / charId' }, 400)
  }

  const client = new KuroClient({ token: body.token })

  try {
    const serverId = guessServerId(body.uid)
    const detail = await client.getRoleDetail(body.uid, serverId, body.charId)
    return c.json(detail)
  } catch (err) {
    if (err instanceof KuroError) {
      return c.json(
        { error: err.message, code: err.code, tokenInvalid: err.isTokenInvalid },
        err.isTokenInvalid ? 401 : 502,
      )
    }
    return c.json({ error: String(err) }, 500)
  }
})

// ---------------------------------------------------------------- 模型列表

/**
 * POST /api/llm/models
 * body: { apiKey, baseUrl }
 *
 * 用给定的 key 去服务商拉当前可用模型列表。
 *
 * 为什么用 POST 而不是 GET：key 不能出现在 URL 里（会进访问日志、
 * 浏览器历史、Referer）。虽然我们的 logger 只打方法和路径，
 * 但把密钥放在 body 是更稳妥的默认做法。
 *
 * key 只在本请求内使用，不落盘、不记录。
 */
app.post('/api/llm/models', async (c) => {
  const body = (await c.req.json()) as { apiKey?: string; baseUrl?: string }
  const apiKey = body.apiKey?.trim()
  const baseUrl = body.baseUrl?.trim()

  if (!apiKey) return c.json({ error: '缺少 apiKey' }, 400)
  if (!baseUrl) return c.json({ error: '缺少 baseUrl' }, 400)

  // 5 秒超时：探测模型不该让用户等太久
  const signal = AbortSignal.timeout(5000)

  try {
    const models = await listModels(baseUrl, apiKey, signal)
    return c.json({ models })
  } catch (err) {
    if (err instanceof LlmError) {
      // 401/403 是最常见的：key 无效或没权限
      const hint =
        err.status === 401 || err.status === 403
          ? 'key 无效或没有权限'
          : err.status === 404
            ? '该服务商不支持 /models 接口'
            : undefined
      return c.json(
        { error: err.message, status: err.status, hint },
        err.status === 401 || err.status === 403 ? 401 : 502,
      )
    }
    if (err instanceof Error && err.name === 'TimeoutError') {
      return c.json(
        {
          error: '请求服务商超时（5 秒）',
          hint: '检查 Base URL 是否正确、网络是否能访问该服务商',
        },
        504,
      )
    }
    return c.json({ error: String(err) }, 500)
  }
})

// ---------------------------------------------------------------- 对话

/**
 * POST /api/chat
 * body: { messages: [{ role, content }] }
 *
 * 返回 SSE 流。事件类型见 llm/chat.ts 的 ChatEvent。
 *
 * 凭证来源（优先级从高到低）：
 *   1. 请求头 x-llm-api-key（用户自己的 key）
 *   2. 环境变量 GLM_API_KEY（部署者自己配的，可选）
 *
 * 服务端不内置任何共享额度：两者都没有时直接拒绝。
 */
app.post('/api/chat', async (c) => {
  const body = (await c.req.json()) as {
    messages?: { role: string; content: string }[]
  }

  const creds = readCredentials(c.req.raw.headers)
  const config = resolveProvider(creds)

  if (!config) {
    return c.json(
      {
        error: '未配置 LLM 凭证',
        hint: '请先在「模型设置」里填入你的 API Key',
      },
      503,
    )
  }

  // 用 ReadableStream 把 ChatEvent 转成 SSE
  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: unknown) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
      }

      try {
        for await (const event of chat(config, { messages: body.messages ?? [] })) {
          send(event)
        }
      } catch (err) {
        send({ type: 'error', message: String(err) })
      } finally {
        controller.enqueue(encoder.encode('data: [DONE]\n\n'))
        controller.close()
      }
    },
  })

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      // 关闭 Nginx 缓冲，否则流式会被攒成一整块
      'x-accel-buffering': 'no',
    },
  })
})

// ---------------------------------------------------------------- 启动

const port = Number(process.env.PORT ?? 8787)

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`API 已启动：http://localhost:${info.port}`)
})
