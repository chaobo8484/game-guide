/**
 * listModels 的单元测试。
 *
 * 为什么需要 mock server：`listModels` 的核心逻辑是**解析各种服务商的响应形态**，
 * 而不是发请求本身。真实服务商需要有效 key，测试环境拿不到，
 * 所以起一个本地 HTTP 服务返回各种形态，验证解析是否正确。
 *
 * 用 node:test 而不是 vitest：这个包（api）的现有测试也是 node:test。
 */

import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { LlmError, listModels } from './provider.ts'

/** 当前服务器要返回的响应 */
let responder: (path: string) => { status: number; body: string } = () => ({
  status: 200,
  body: '{"data":[]}',
})

const server = createServer((req, res) => {
  const { status, body } = responder(req.url ?? '')
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(body)
})

let base = ''

before(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address() as AddressInfo
  base = `http://127.0.0.1:${addr.port}`
})

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

describe('listModels', () => {
  it('解析标准的 { data: [...] } 形态', async () => {
    responder = () => ({
      status: 200,
      body: JSON.stringify({
        object: 'list',
        data: [
          { id: 'glm-4.6', object: 'model' },
          { id: 'glm-4.7-flash', object: 'model' },
        ],
      }),
    })

    const models = await listModels(base, 'key')
    assert.deepEqual(
      models.map((m) => m.id),
      ['glm-4.6', 'glm-4.7-flash'],
    )
  })

  it('解析少数中转站直接返回数组的形态', async () => {
    responder = () => ({
      status: 200,
      body: JSON.stringify([{ id: 'b-model' }, { id: 'a-model' }]),
    })

    const models = await listModels(base, 'key')
    // 结果应按字母序
    assert.deepEqual(
      models.map((m) => m.id),
      ['a-model', 'b-model'],
    )
  })

  it('解析纯字符串数组', async () => {
    responder = () => ({
      status: 200,
      body: JSON.stringify(['z-model', 'a-model']),
    })

    const models = await listModels(base, 'key')
    assert.deepEqual(
      models.map((m) => m.id),
      ['a-model', 'z-model'],
    )
  })

  it('去重并丢弃无效条目', async () => {
    responder = () => ({
      status: 200,
      body: JSON.stringify({
        data: [
          { id: 'dup' },
          { id: 'dup' },
          { id: '' },
          { id: null },
          {},
          { id: 'ok' },
        ],
      }),
    })

    const models = await listModels(base, 'key')
    assert.deepEqual(
      models.map((m) => m.id),
      ['dup', 'ok'],
    )
  })

  it('响应里没有 data 时返回空数组而不是抛错', async () => {
    responder = () => ({ status: 200, body: '{"object":"list"}' })
    const models = await listModels(base, 'key')
    assert.deepEqual(models, [])
  })

  it('末尾带斜杠的 baseUrl 不会拼出双斜杠', async () => {
    let seen = ''
    responder = (path) => {
      seen = path
      return { status: 200, body: '{"data":[]}' }
    }

    await listModels(`${base}/`, 'key')
    assert.equal(seen, '/models')
  })

  it('非 2xx 时抛 LlmError 并带上状态码', async () => {
    responder = () => ({ status: 401, body: '{"error":"bad key"}' })

    await assert.rejects(
      () => listModels(base, 'key'),
      (err: unknown) => {
        assert.ok(err instanceof LlmError)
        assert.equal(err.status, 401)
        return true
      },
    )
  })

  it('发送 Bearer 鉴权头', async () => {
    let auth = ''
    responder = () => ({ status: 200, body: '{"data":[]}' })
    // 用一个小技巧捕获请求头：临时替换 responder 无法拿到 req，
    // 所以这里改用独立的一次请求验证
    const orig = server.listeners('request')
    server.removeAllListeners('request')
    server.on('request', (req, res) => {
      auth = req.headers.authorization ?? ''
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"data":[]}')
    })

    try {
      await listModels(base, 'secret-key')
    } finally {
      server.removeAllListeners('request')
      for (const l of orig) server.on('request', l as never)
    }

    assert.equal(auth, 'Bearer secret-key')
  })
})
