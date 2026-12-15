/**
 * 派生数据的读取与计算。
 *
 * 数据由 scripts/build_data.py 生成，位于仓库根 data/wuthering-waves/。
 * 前后端共用这一份逻辑，避免两边算法不一致。
 */

import type { Curves, DataMeta, Role, RoleStats, Weapon } from './types.ts'

/** 万分制基数 */
const SCALE = 10000

export interface GameData {
  roles: Role[]
  weapons: Weapon[]
  curves: Curves
  meta: DataMeta
}

/** 按 ID 建索引 */
export function indexById<T extends { id: number }>(items: T[]): Map<number, T> {
  return new Map(items.map((item) => [item.id, item]))
}

/**
 * 计算角色在指定等级的最终面板。
 *
 * 公式：面板 = base × curve(level, breachLevel) / 10000
 *
 * 注意 (level, breachLevel) 是复合主键：20/40/50/60/70/80 这 6 个等级
 * 同时存在突破前后两行，突破后数值更高。
 */
export function computeRoleStats(
  role: Role,
  curves: Curves,
  level: number,
  breachLevel: number,
): RoleStats | null {
  const curve = curves.role[`${level}:${breachLevel}`]
  if (!curve) return null

  const scale = (base: number | null, ratio: number | null): number | null =>
    base == null || ratio == null ? null : Math.round((base * ratio) / SCALE)

  return {
    level,
    breachLevel,
    hp: scale(role.base.hp, curve.hp),
    atk: scale(role.base.atk, curve.atk),
    def: scale(role.base.def, curve.def),
    critRate: role.base.critRate,
    critDmg: role.base.critDmg,
    energyRegen: role.base.energyRegen,
  }
}

/**
 * 计算武器在指定等级的最终攻击力。
 *
 * 公式：攻击 = baseAtk × weaponCurve(level, breachLevel) / 10000
 * 例：47 × 125000 / 10000 = 588（五星 90 级）
 */
export function computeWeaponAtk(
  weapon: Weapon,
  curves: Curves,
  level: number,
  breachLevel: number,
): number | null {
  if (weapon.baseAtk == null || weapon.atkCurveId == null) return null
  const curveGroup = curves.weapon[String(weapon.atkCurveId)]
  if (!curveGroup) return null
  const ratio = curveGroup[`${level}:${breachLevel}`]
  if (ratio == null) return null
  return Math.round((weapon.baseAtk * ratio) / SCALE)
}

/** 指定等级可用的突破等级（UI 选择器用） */
export function breachLevelsFor(curves: Curves, level: number): number[] {
  const out: number[] = []
  for (const key of Object.keys(curves.role)) {
    const [lv, breach] = key.split(':').map(Number)
    if (lv === level) out.push(breach)
  }
  return out.sort((a, b) => a - b)
}

/** 该等级下的最高突破等级（默认选择用） */
export function maxBreachFor(curves: Curves, level: number): number {
  const levels = breachLevelsFor(curves, level)
  return levels.length ? levels[levels.length - 1] : 0
}

/** 某角色可用的武器（同武器类型） */
export function weaponsForRole(role: Role, weapons: Weapon[]): Weapon[] {
  return weapons.filter((w) => w.weaponType === role.weaponType)
}
