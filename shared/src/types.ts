/**
 * 游戏静态数据类型。
 *
 * 与 data/wuthering-waves/*.json 一一对应。
 * 由 scripts/build_data.py 生成，字段含义见该脚本。
 */

/** 角色 1 级基础面板（万分制已归一化为小数） */
export interface BaseStats {
  /** 生命值（1 级） */
  hp: number | null
  /** 攻击力（1 级） */
  atk: number | null
  /** 防御力（1 级） */
  def: number | null
  /** 暴击率，0.05 表示 5% */
  critRate: number | null
  /** 暴击伤害，1.5 表示 150% */
  critDmg: number | null
  /** 共鸣效率，1.0 表示 100% */
  energyRegen: number | null
}

export interface Role {
  id: number
  weaponType: number
  weaponTypeName: string | null
  element: number
  elementName: string | null
  rarity: number
  maxLevel: number
  breachId: number
  base: BaseStats
}

/** 武器副属性 */
export interface SubStat {
  /** 内部字段名，如 Crit */
  key: string | null
  /** 可读名，如「暴击率」 */
  name: string | null
  /** 数值，百分比已归一化（0.054 表示 5.4%） */
  value: number | null
  isPercent: boolean
}

export interface Weapon {
  id: number
  weaponType: number
  weaponTypeName: string | null
  rarity: number
  resonLevelLimit: number
  /**
   * 1 级基础攻击力。
   *
   * 注意：上游 WeaponConf 的 FirstPropId.Value 就是这个值（如 47），
   * 不是「主词条加成」。配合 atkCurveId 算成长。
   */
  baseAtk: number | null
  /** 90 级基础攻击力 */
  baseAtk90: number | null
  /** 攻击成长曲线 ID */
  atkCurveId: number | null
  /** 副属性（真正的副词条是上游的 SecondPropId） */
  subStat: SubStat | null
}

/** 角色成长曲线中的一行，万分制倍率 */
export interface CurvePoint {
  hp: number | null
  atk: number | null
  def: number | null
}

export interface Curves {
  /** key 为 `${level}:${breachLevel}` */
  role: Record<string, CurvePoint>
  /** 按 CurveId 分组，value 为万分制倍率 */
  weapon: Record<string, Record<string, number>>
}

export interface DataMeta {
  schemaVersion: number
  source: string
  generatedAt: string
  rowCounts: {
    roles: number
    weapons: number
    roleCurveRows: number
    weaponCurves: number
  }
  checksum: string
  notes: string[]
}

/** 计算后的角色面板 */
export interface RoleStats {
  level: number
  breachLevel: number
  hp: number | null
  atk: number | null
  def: number | null
  critRate: number | null
  critDmg: number | null
  energyRegen: number | null
}
