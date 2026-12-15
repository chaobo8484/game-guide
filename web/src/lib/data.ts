/**
 * 前端数据访问层。
 *
 * 数据读取与计算逻辑全部来自 @game-forward/shared，
 * 与 API 服务端共用同一份实现，避免算法不一致。
 */

import {
  computeRoleStats,
  computeWeaponAtk,
  indexById,
  maxBreachFor,
  weaponsForRole,
} from '@game-forward/shared'
import type { Curves, DataMeta, Role, RoleStats, Weapon } from '@game-forward/shared'

import curvesJson from '@data/curves.json'
import metaJson from '@data/META.json'
import rolesJson from '@data/roles.json'
import weaponsJson from '@data/weapons.json'

export const roles = rolesJson as Role[]
export const weapons = weaponsJson as Weapon[]
export const curves = curvesJson as Curves
export const meta = metaJson as DataMeta

export const roleById = indexById(roles)
export const weaponById = indexById(weapons)

export { weaponsForRole }

/** 计算角色面板（委托给 shared） */
export function getRoleStats(
  roleId: number,
  level: number,
  breachLevel: number,
): RoleStats | null {
  const role = roleById.get(roleId)
  if (!role) return null
  return computeRoleStats(role, curves, level, breachLevel)
}

/** 计算武器攻击力（委托给 shared） */
export function getWeaponAtk(weapon: Weapon, level: number, breachLevel: number) {
  return computeWeaponAtk(weapon, curves, level, breachLevel)
}

/** 该等级默认的突破等级 */
export function defaultBreach(level: number): number {
  return maxBreachFor(curves, level)
}
