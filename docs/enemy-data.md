# 敌人数据：怎么获取

> 实测调研 2026-12-15。结论：**抗性拿不到，等级和防御可以算。**

## 结论速览

| 数据 | 能否从配置库拿到 | 方案 |
| --- | --- | --- |
| 敌方等级 | ✅ 可以 | 用户选 / 预设 |
| 敌方防御 | ✅ 可以算 | `8 × 等级 + 792`（公式推导，非查表） |
| 敌方生命 | ✅ 有曲线表 | `MonsterPropertyGrowth` |
| 敌方攻击 | ✅ 有曲线表 | 同上 |
| **元素抗性** | ❌ **拿不到** | **写死常量** |
| 怪物列表/名称 | ✅ 有 | `MonsterInfo`（249 个） |
| BOSS 标识 | ⚠️ 部分 | `RarityId` 可区分 |

**关键结论：抗性是战斗逻辑，不在配置表里，必须写死。**

---

## 一、配置库里到底有什么

我扫描了 `Dimbreath/WutheringData` 的 1395 个 ConfigDB 文件，敌人相关的只有这几张：

### `MonsterPropertyGrowth.json`（480 行）

```
Id, CurveId, Level, LifeMaxRatio, AtkRatio, DefRatio,
HardnessMaxRatio, HardnessRatio, HardnessRecoverRatio,
RageMaxRatio, RageRatio, RageRecoverRatio, WeaknessBuildUpMaxRatio
```

有生命/攻击/防御/韧性/怒气/削韧的成长曲线，**4 个 CurveId**：

| CurveId | 行数 | 最高等级 |
| --- | --- | --- |
| 0 | 120 | 120 |
| 1001 | 120 | 120 |
| 2001 | 120 | 120 |
| 3001 | 120 | 120 |

不同 CurveId 大概对应不同强度档位的怪物（普通/精英/BOSS）。

**但没有任何抗性字段。**

### `MonsterInfo.json`（249 条）

```
Id, Name, RarityId, Icon, ElementIdArray, MonsterEntityId, ...
```

有怪物 ID、名称引用、稀有度、**自身属性**（`ElementIdArray`）。

实测的 `RarityId` 分布（可用来区分强度档位）：

| RarityId | 数量 | 推测 |
| --- | --- | --- |
| 1 | 104 | 普通小怪 |
| 2 | 86 | 强化小怪 |
| 3 | 42 | 精英 / 小 BOSS |
| 4 | 17 | BOSS |

`ElementIdArray` 的分布也验证了这一点：单属性怪物占绝大多数
（`[1]` 30 个、`[2]` 34 个……），少数是双属性（`[1,4]` 3 个）。

注意：`ElementIdArray` 是**怪物自己的属性**（比如某个 BOSS 是火属性），
不是它对各属性的抗性。这两个概念完全不同。

### 其他相关表（都没有抗性）

| 表 | 内容 | 有抗性 |
| --- | --- | --- |
| `MonsterBattleConf` | 战斗参数（锁定系数、体型） | ❌ |
| `MonsterBodyTypeConfig` | 体型/镜头 | ❌ |
| `MonsterPerformanceConf` | 技能/表现 | ❌ |
| `AbnormalDamageConfig` | 异常伤害（按等级） | ❌ |

---

## 二、为什么抗性拿不到

这是理解问题的关键：**抗性是战斗运行时逻辑，不是配置数据。**

拆包得到的是「配置表」——策划填的静态数据。
而抗性往往：

1. 硬编码在 C++ 战斗代码里
2. 或者在服务器端逻辑中
3. 或者按「怪物标签」在运行时映射

所以即使再换数据源，**大概率也拿不到**。这不是我们数据源的问题。

### 那社区的抗性数据从哪来

都是**实测**出来的：

- 打同一个怪，记录不同属性技能的伤害
- 反推抗性值
- 多次采样取平均

wutheringwaves.gg 那篇攻略说"精确数值未知，实测约 52%"就是这个过程。

---

## 三、实际方案：常量 + 预设

### 抗性写死为常量

社区已达成共识的近似值：

```ts
/** 常规小怪：全属性 10% 抗性 */
const STANDARD_MOB_RES = 0.1

/** 元素 BOSS：同属性 40%，其余 10% */
const ELEMENTAL_BOSS_RES = { same: 0.4, other: 0.1 }
```

**这足够做武器对比了。** 因为对比两把武器时，抗性是公因子，会约掉：

```
武器A伤害 / 武器B伤害 = (总攻击A × 防御区A) / (总攻击B × 防御区B)
```

抗性项在分子分母同时出现，直接消掉。

> **所以：抗性不精确不影响核心功能。** 只有做"绝对伤害数值"时才需要精确抗性。

### 防御用公式，不用查表

配置库里**没有**敌人防御表，因为防御是按等级算的：

```
敌方防御 = 8 × 敌方等级 + 792
```

这是从公式推导的，不需要数据。所以「敌人防御」这一项我们**永远不缺**。

### 等级让用户选

敌人的等级是场景决定的（大世界 / 深塔 / BOSS），不是固定值。
所以做成可选：

```ts
const ENEMY_PRESETS = [
  { name: '常规小怪', level: 90, res: 0.1 },
  { name: '精英怪',   level: 90, res: 0.1 },
  { name: '元素BOSS', level: 90, res: 0.4, note: '同属性' },
]
```

---

## 四、要不要存仓库？

### 答案：**存，但只需要几十行**

对比一下两种数据：

| 数据 | 体积 | 是否进仓库 |
| --- | --- | --- |
| `MonsterPropertyGrowth` 原始表 | 约 90 KB | ❌ 不进 |
| 我们实际需要的 | **约 1 KB** | ✅ 进仓库 |

因为我们只需要：

1. **抗性常量**（2 个数字）
2. **敌人预设**（3–5 条配置）
3. 可能再加几个常见 BOSS 的名称和属性

这些是**人工整理的常量**，不是上游数据。

### 建议的数据文件

```jsonc
// data/wuthering-waves/enemies.json
{
  "schemaVersion": 1,
  "note": "抗性为社区实测近似值，非官方数据",
  "source": "community-measured",
  "presets": [
    {
      "id": "mob",
      "name": "常规小怪",
      "level": 90,
      "baseResistance": 0.1,
      "dmgReduction": 0
    },
    {
      "id": "elite",
      "name": "精英怪",
      "level": 90,
      "baseResistance": 0.1,
      "dmgReduction": 0
    },
    {
      "id": "boss-elemental",
      "name": "元素BOSS",
      "level": 90,
      "baseResistance": 0.4,
      "note": "同属性抗性；其他属性为 0.1",
      "dmgReduction": 0
    }
  ],
  "commonBosses": [
    { "id": 330000010, "name": "无归的谬误", "element": 6, "res": 0.4 }
  ]
}
```

**为什么这个进仓库是合理的**：

1. **体积小**：1 KB
2. **是人工整理的知识**，不是上游原始数据
3. **需要评审**：抗性填错会导致推荐错误，进 git 能 diff、能回滚
4. **来源标注清楚**：`"source": "community-measured"` 明确不是官方数据

这和之前「角色/武器数值」的决策逻辑一致：**事实性数字进仓库，原始资产不进**。

### 不需要 API

敌人数据是**静态的、小的、几乎不变**的。
没有理由走 API —— 那只会增加延迟和失败点。

只有一种情况需要 API：如果以后要做「实时更新社区抗性数据」，
但那时候也应该走「构建时拉取 → 提交仓库」的模式，而不是运行时请求。

---

## 五、实现建议

### 第一版（现在就能做）

```ts
// shared/src/damage.ts
export interface EnemyProfile {
  level: number
  /** 对该属性的基础抗性 */
  baseResistance: number
  dmgReduction: number
}

export const STANDARD_MOB: EnemyProfile = {
  level: 90,
  baseResistance: 0.1,
  dmgReduction: 0,
}

/** 防御区：不需要数据，纯公式 */
export function defMultiplier(attackerLv: number, enemy: EnemyProfile, defIgnore = 0): number {
  const enemyDef = 8 * enemy.level + 792
  return (800 + 8 * attackerLv) / ((800 + 8 * attackerLv) + enemyDef * (1 - defIgnore))
}
```

### 什么时候需要更精确

只有这两个场景：

1. **展示绝对伤害数值**（"这一击打 18420 点"）
2. **跨属性对比**（"冷凝队打火 BOSS 好还是气动队好"）

如果只是"换武器提升 X%"，现在的常量完全够用。

---

## 六、一句话总结

> **抗性拿不到（是战斗逻辑不是配置），写死社区实测常量即可。**
> **防御是公式算的，永远不缺。存 1 KB 的预设进仓库，不需要 API。**
> **而且对比武器时抗性是公因子，会约掉——不精确也不影响核心功能。**

---

## 附：可选的进阶方案

如果以后想做「按具体怪物算」，配置库能提供这些（都是静态数据，仍不需要 API）：

| 用途 | 数据源 |
| --- | --- |
| 怪物列表 + 名称 | `MonsterInfo`（249 条，`RarityId` 分 4 档） |
| 怪物自身属性 | `MonsterInfo.ElementIdArray` |
| 怪物生命/攻击/防御成长 | `MonsterPropertyGrowth`（4 组曲线，各 120 级） |

但这些对「推荐出装」帮助有限——**因为武器对比不需要知道打的是什么怪**。
先把核心功能做扎实，这部分可以后置。
