/**
 * 工具层的单元测试。
 *
 * 不需要真实 LLM，直接验证工具返回的数值是否正确。
 * 运行：npx tsx api/src/llm/tools.test.ts
 */

import assert from 'node:assert/strict'
import { runTool } from './tools.ts'

let passed = 0
let failed = 0

async function test(name: string, fn: () => Promise<void>) {
  try {
    await fn()
    console.log(`  [OK]   ${name}`)
    passed++
  } catch (err) {
    console.log(`  [FAIL] ${name}`)
    console.log(`         ${String(err).slice(0, 300)}`)
    failed++
  }
}

console.log('=== list_roles ===')

await test('无参数返回全部 50 个角色', async () => {
  const r = await runTool('list_roles', '{}')
  assert.equal(r.ok, true)
  assert.equal((r.data as any).count, 50)
})

await test('按属性筛选（气动）', async () => {
  const r = await runTool('list_roles', '{"element":"气动"}')
  assert.equal(r.ok, true)
  const d = r.data as any
  assert.ok(d.count > 0, '应该至少有一个气动角色')
  assert.ok(d.roles.every((x: any) => x.element === '气动'))
})

await test('按武器类型筛选（长刃）', async () => {
  const r = await runTool('list_roles', '{"weaponType":"长刃"}')
  const d = r.data as any
  assert.ok(d.roles.every((x: any) => x.weaponType === '长刃'))
})

console.log('\n=== get_role_stats ===')

await test('卡卡罗 1301 在 90 级的面板', async () => {
  const r = await runTool('get_role_stats', '{"roleId":1301}')
  assert.equal(r.ok, true)
  const d = r.data as any
  assert.equal(d.level, 90)
  assert.equal(d.breachLevel, 6)
  // 之前 Python 脚本算出的值，交叉验证
  assert.equal(d.stats.hp, 10500)
  assert.equal(d.stats.atk, 438)
})

await test('1 级面板应远小于 90 级', async () => {
  const r = await runTool('get_role_stats', '{"roleId":1301,"level":1}')
  const d = r.data as any
  assert.equal(d.level, 1)
  assert.ok(d.stats.hp < 2000, `1 级生命应该很小，实际 ${d.stats.hp}`)
})

await test('不存在的角色应报错', async () => {
  const r = await runTool('get_role_stats', '{"roleId":999999}')
  assert.equal(r.ok, false)
  assert.match(r.error ?? '', /找不到角色/)
})

console.log('\n=== get_weapon_candidates ===')

await test('卡卡罗可用武器都是长刃，按攻击降序', async () => {
  const r = await runTool('get_weapon_candidates', '{"roleId":1301,"limit":5}')
  assert.equal(r.ok, true)
  const d = r.data as any
  assert.equal(d.weaponType, '长刃')
  assert.ok(d.weapons.length > 0)
  // 检查降序
  for (let i = 1; i < d.weapons.length; i++) {
    assert.ok(
      d.weapons[i - 1].atkAtLevel >= d.weapons[i].atkAtLevel,
      '应该按攻击力降序',
    )
  }
})

console.log('\n=== compare_weapons ===')

await test('五星武器应优于一星武器', async () => {
  // 21010015 是五星长刃（90 级 588 攻击），21010011 是一星（250）
  const r = await runTool(
    'compare_weapons',
    '{"roleId":1301,"weaponIdA":21010011,"weaponIdB":21010015}',
  )
  assert.equal(r.ok, true)
  const d = r.data as any
  assert.ok(d.delta > 0, '换成五星应该提升')
  assert.ok(d.deltaPercent > 20, `提升应该显著，实际 ${d.deltaPercent}%`)
  assert.match(d.conclusion, /提升/)
})

await test('武器类型不匹配应报错', async () => {
  // 21020011 是迅刀，卡卡罗需要长刃
  const r = await runTool(
    'compare_weapons',
    '{"roleId":1301,"weaponIdA":21020011,"weaponIdB":21010015}',
  )
  assert.equal(r.ok, false)
  assert.match(r.error ?? '', /类型/)
})

await test('总攻击 = 角色攻击 + 武器攻击', async () => {
  const r = await runTool(
    'compare_weapons',
    '{"roleId":1301,"weaponIdA":21010015,"weaponIdB":21010016}',
  )
  const d = r.data as any
  assert.equal(d.weaponA.totalAtk, d.characterAtk + d.weaponA.atk)
  assert.equal(d.weaponB.totalAtk, d.characterAtk + d.weaponB.atk)
})

console.log('\n=== 错误处理 ===')

await test('非法 JSON 参数', async () => {
  const r = await runTool('list_roles', '{invalid json')
  assert.equal(r.ok, false)
  assert.match(r.error ?? '', /JSON/)
})

await test('未知工具', async () => {
  const r = await runTool('nonexistent_tool', '{}')
  assert.equal(r.ok, false)
  assert.match(r.error ?? '', /未知工具/)
})

console.log(`\n结果：${passed} 通过，${failed} 失败`)
process.exit(failed > 0 ? 1 : 0)
