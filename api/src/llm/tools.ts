/**
 * 给 LLM 的工具集。
 *
 * 设计原则：**每个工具返回"已算好的、可直接说出口的结论"**。
 * 模型不需要做算术，只需组织语言——这正好避开小模型算错的弱点。
 *
 * 工具返回的数据全部来自本地静态数据（data/wuthering-waves/），
 * 不涉及玩家隐私，也不需要 token。
 */

import {
  breachLevelsFor,
  computeRoleStats,
  computeWeaponAtk,
  maxBreachFor,
  weaponsForRole,
} from '@game-forward/shared'
import type { ToolDefinition } from './provider.ts'
import { loadGameData } from '../data.ts'

/** 工具的 OpenAI schema */
export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'list_roles',
      description:
        '列出所有可玩角色。可按属性或武器类型筛选。返回角色 ID、名称、星级、属性、武器类型。',
      parameters: {
        type: 'object',
        properties: {
          element: {
            type: 'string',
            description: '按属性筛选：冷凝/热熔/导电/气动/衍射/湮灭',
          },
          weaponType: {
            type: 'string',
            description: '按武器类型筛选：长刃/迅刀/佩枪/臂铠/音感仪',
          },
          rarity: {
            type: 'number',
            description: '按星级筛选：4 或 5',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_role_stats',
      description:
        '查询某个角色在指定等级的面板（生命/攻击/防御/暴击率/暴击伤害）。不传等级默认 90 级满突破。',
      parameters: {
        type: 'object',
        properties: {
          roleId: { type: 'number', description: '角色 ID，如 1301' },
          level: { type: 'number', description: '等级 1-90，默认 90' },
        },
        required: ['roleId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_weapon_candidates',
      description:
        '查询某个角色可用的武器列表（自动按武器类型过滤），按指定等级的攻击力降序排列。',
      parameters: {
        type: 'object',
        properties: {
          roleId: { type: 'number', description: '角色 ID' },
          level: { type: 'number', description: '等级 1-90，默认 90' },
          limit: { type: 'number', description: '返回数量上限，默认 5' },
        },
        required: ['roleId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'compare_weapons',
      description:
        '对比两把武器对某角色的收益差异，返回总攻击和相对提升百分比。用于回答"该换哪把武器"。',
      parameters: {
        type: 'object',
        properties: {
          roleId: { type: 'number', description: '角色 ID' },
          weaponIdA: { type: 'number', description: '当前武器 ID' },
          weaponIdB: { type: 'number', description: '待比较武器 ID' },
          level: { type: 'number', description: '等级，默认 90' },
        },
        required: ['roleId', 'weaponIdA', 'weaponIdB'],
      },
    },
  },
]

/** 工具执行结果 */
export interface ToolResult {
  ok: boolean
  data?: unknown
  error?: string
}

/** 执行工具调用 */
export async function runTool(name: string, rawArgs: string): Promise<ToolResult> {
  let args: Record<string, unknown>
  try {
    args = rawArgs ? JSON.parse(rawArgs) : {}
  } catch {
    return { ok: false, error: `参数不是合法 JSON：${rawArgs.slice(0, 100)}` }
  }

  try {
    switch (name) {
      case 'list_roles':
        return { ok: true, data: await listRoles(args) }
      case 'get_role_stats':
        return { ok: true, data: await getRoleStats(args) }
      case 'get_weapon_candidates':
        return { ok: true, data: await getWeaponCandidates(args) }
      case 'compare_weapons':
        return { ok: true, data: await compareWeapons(args) }
      default:
        return { ok: false, error: `未知工具：${name}` }
    }
  } catch (err) {
    return { ok: false, error: String(err) }
  }
}

// ---------------------------------------------------------------- 各工具实现

async function listRoles(args: Record<string, unknown>) {
  const { roles } = await loadGameData()
  let filtered = roles

  if (typeof args.element === 'string') {
    filtered = filtered.filter((r) => r.elementName === args.element)
  }
  if (typeof args.weaponType === 'string') {
    filtered = filtered.filter((r) => r.weaponTypeName === args.weaponType)
  }
  if (typeof args.rarity === 'number') {
    filtered = filtered.filter((r) => r.rarity === args.rarity)
  }

  return {
    count: filtered.length,
    roles: filtered.map((r) => ({
      roleId: r.id,
      name: r.elementName ? `${r.elementName}·${r.weaponTypeName}` : String(r.id),
      rarity: r.rarity,
      element: r.elementName,
      weaponType: r.weaponTypeName,
    })),
  }
}

async function getRoleStats(args: Record<string, unknown>) {
  const roleId = Number(args.roleId)
  if (!Number.isFinite(roleId)) throw new Error('roleId 必须是数字')

  const { roles, curves } = await loadGameData()
  const role = roles.find((r) => r.id === roleId)
  if (!role) throw new Error(`找不到角色 ${roleId}`)

  const level = Number(args.level ?? 90)
  const breach = maxBreachFor(curves, level)
  const stats = computeRoleStats(role, curves, level, breach)
  if (!stats) throw new Error(`等级 ${level} 无对应成长曲线`)

  return {
    roleId,
    rarity: role.rarity,
    element: role.elementName,
    weaponType: role.weaponTypeName,
    level,
    breachLevel: breach,
    stats: {
      hp: stats.hp,
      atk: stats.atk,
      def: stats.def,
      critRate: stats.critRate,
      critDmg: stats.critDmg,
      energyRegen: stats.energyRegen,
    },
    availableBreaches: breachLevelsFor(curves, level),
  }
}

async function getWeaponCandidates(args: Record<string, unknown>) {
  const roleId = Number(args.roleId)
  if (!Number.isFinite(roleId)) throw new Error('roleId 必须是数字')

  const { roles, weapons, curves } = await loadGameData()
  const role = roles.find((r) => r.id === roleId)
  if (!role) throw new Error(`找不到角色 ${roleId}`)

  const level = Number(args.level ?? 90)
  const limit = Number(args.limit ?? 5)
  const breach = maxBreachFor(curves, level)

  const list = weaponsForRole(role, weapons)
    .map((w) => ({
      weaponId: w.id,
      rarity: w.rarity,
      atkAtLevel: computeWeaponAtk(w, curves, level, breach),
      subStat: w.subStat
        ? {
            name: w.subStat.name,
            value: w.subStat.value,
            isPercent: w.subStat.isPercent,
          }
        : null,
    }))
    .sort((a, b) => (b.atkAtLevel ?? 0) - (a.atkAtLevel ?? 0))
    .slice(0, limit)

  return {
    roleId,
    weaponType: role.weaponTypeName,
    level,
    count: list.length,
    weapons: list,
  }
}

async function compareWeapons(args: Record<string, unknown>) {
  const roleId = Number(args.roleId)
  const idA = Number(args.weaponIdA)
  const idB = Number(args.weaponIdB)
  if (![roleId, idA, idB].every(Number.isFinite)) {
    throw new Error('roleId / weaponIdA / weaponIdB 都必须是数字')
  }

  const { roles, weapons, curves } = await loadGameData()
  const role = roles.find((r) => r.id === roleId)
  if (!role) throw new Error(`找不到角色 ${roleId}`)

  const wA = weapons.find((w) => w.id === idA)
  const wB = weapons.find((w) => w.id === idB)
  if (!wA) throw new Error(`找不到武器 ${idA}`)
  if (!wB) throw new Error(`找不到武器 ${idB}`)
  if (wA.weaponType !== role.weaponType || wB.weaponType !== role.weaponType) {
    throw new Error(`武器类型与角色不匹配（角色需要 ${role.weaponTypeName}）`)
  }

  const level = Number(args.level ?? 90)
  const breach = maxBreachFor(curves, level)
  const stats = computeRoleStats(role, curves, level, breach)
  if (!stats?.atk) throw new Error('角色面板缺失')

  const atkA = computeWeaponAtk(wA, curves, level, breach) ?? 0
  const atkB = computeWeaponAtk(wB, curves, level, breach) ?? 0

  // 简化模型：总攻击 = 角色基础攻击 + 武器攻击
  // 对比时其他乘区（技能倍率/防御/抗性）相同，可约掉
  const totalA = stats.atk + atkA
  const totalB = stats.atk + atkB
  const delta = totalB - totalA
  const deltaPercent = totalA > 0 ? (delta / totalA) * 100 : 0

  return {
    roleId,
    level,
    characterAtk: stats.atk,
    weaponA: { id: idA, atk: atkA, totalAtk: totalA, rarity: wA.rarity },
    weaponB: { id: idB, atk: atkB, totalAtk: totalB, rarity: wB.rarity },
    delta,
    deltaPercent: Math.round(deltaPercent * 10) / 10,
    conclusion:
      delta > 0
        ? `换成 ${idB} 后总攻击提升 ${Math.round(deltaPercent * 10) / 10}%`
        : delta < 0
          ? `换成 ${idB} 后总攻击下降 ${Math.abs(Math.round(deltaPercent * 10) / 10)}%`
          : '两把武器攻击力相同',
    note: '仅比较基础攻击力，未计入武器特效、副属性与声骸加成',
  }
}
