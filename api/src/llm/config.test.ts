/**
 * 配置解析的单元测试。
 *
 * 验证：模型名 / baseUrl / key 的优先级是否正确。
 * 不需要真实 key，纯逻辑测试。
 *
 * 运行：npx tsx api/src/llm/config.test.ts
 */

import assert from 'node:assert/strict'
import { readCredentials, resolveProvider } from './config.ts'

let passed = 0
let failed = 0

function test(name: string, fn: () => void) {
  try {
    fn()
    console.log(`  [OK]   ${name}`)
    passed++
  } catch (err) {
    console.log(`  [FAIL] ${name}`)
    console.log(`         ${String(err).slice(0, 300)}`)
    failed++
  }
}

// 清理环境变量，保证测试确定性
delete process.env.GLM_API_KEY
delete process.env.GLM_BASE_URL
delete process.env.GLM_MODEL

console.log('=== 无任何凭证 ===')

test('没有 key 也没有环境变量时返回 null', () => {
  assert.equal(resolveProvider({}), null)
})

test('只传 model 不传 key 仍返回 null', () => {
  assert.equal(resolveProvider({ model: 'glm-4.6' }), null)
})

console.log('\n=== 服务端配置 ===')

test('环境变量 key 生效，用预设默认模型', () => {
  process.env.GLM_API_KEY = 'server-key'
  const cfg = resolveProvider({})
  assert.ok(cfg)
  assert.equal(cfg.apiKey, 'server-key')
  assert.equal(cfg.model, 'glm-4.7-flash')
  assert.equal(cfg.baseUrl, 'https://open.bigmodel.cn/api/paas/v4')
  delete process.env.GLM_API_KEY
})

test('前端只传 model，服务端有 key 时模型生效', () => {
  process.env.GLM_API_KEY = 'server-key'
  const cfg = resolveProvider({ model: 'glm-4.6' })
  assert.ok(cfg)
  assert.equal(cfg.apiKey, 'server-key')
  assert.equal(cfg.model, 'glm-4.6', '前端选的模型应该覆盖默认')
  delete process.env.GLM_API_KEY
})

console.log('\n=== BYOK ===')

test('BYOK key 优先于服务端 key', () => {
  process.env.GLM_API_KEY = 'server-key'
  const cfg = resolveProvider({
    apiKey: 'user-key',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4.6',
  })
  assert.ok(cfg)
  assert.equal(cfg.apiKey, 'user-key')
  assert.equal(cfg.name, 'byok')
  delete process.env.GLM_API_KEY
})

test('BYOK 可指定自定义 baseUrl 和 model', () => {
  const cfg = resolveProvider({
    apiKey: 'user-key',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  })
  assert.ok(cfg)
  assert.equal(cfg.baseUrl, 'https://api.openai.com/v1')
  assert.equal(cfg.model, 'gpt-4o-mini')
})

// 这条是回归测试：早期版本 BYOK 只传 key 时会回退到智谱默认地址，
// 导致用户的 DeepSeek key 被发到智谱。现在必须直接报错。
test('BYOK 缺 baseUrl 时报错，不静默回退到智谱', () => {
  assert.throws(
    () => resolveProvider({ apiKey: 'user-key', model: 'deepseek-chat' }),
    /缺少 baseUrl/,
  )
})

test('BYOK 缺 model 时报错，不套用智谱的默认模型', () => {
  assert.throws(
    () =>
      resolveProvider({
        apiKey: 'user-key',
        baseUrl: 'https://api.deepseek.com/v1',
      }),
    /缺少 model/,
  )
})

console.log('\n=== 请求头解析 ===')

test('从 Headers 读取全部三个字段', () => {
  const h = new Headers({
    'x-llm-api-key': 'k',
    'x-llm-base-url': 'https://example.com/v1',
    'x-llm-model': 'my-model',
  })
  const creds = readCredentials(h)
  assert.equal(creds.apiKey, 'k')
  assert.equal(creds.baseUrl, 'https://example.com/v1')
  assert.equal(creds.model, 'my-model')
})

test('空头返回 undefined', () => {
  const creds = readCredentials(new Headers())
  assert.equal(creds.apiKey, undefined)
  assert.equal(creds.model, undefined)
})

test('只有 model 头时其他为 undefined', () => {
  const creds = readCredentials(new Headers({ 'x-llm-model': 'glm-4.6' }))
  assert.equal(creds.apiKey, undefined)
  assert.equal(creds.model, 'glm-4.6')
})

console.log(`\n结果：${passed} 通过，${failed} 失败`)
process.exit(failed > 0 ? 1 : 0)
