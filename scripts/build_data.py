#!/usr/bin/env python3
"""构建鸣潮派生数据集。

把上游原始配置（9.2 MB）裁剪成推荐引擎真正需要的事实性数值（约 84 KB）。

设计原则：
  1. 只保留 ID + 数值，剥离所有库洛的文案引用（Name 等字段是引用键，不是字面量）
  2. 原始文件缓存在 .cache/，不进 git
  3. 产出前做校验，上游出问题能立刻发现
  4. META.json 记录来源 commit + 校验和，便于协作者验证数据未被篡改

用法：
    python scripts/build_data.py                # 从上游拉取并构建
    python scripts/build_data.py --offline      # 只用 .cache/ 里的缓存
    python scripts/build_data.py --check        # 只校验已有产出

只依赖标准库，Python 3.9+。
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

# ---------------------------------------------------------------- 配置

UPSTREAM_REPO = "Dimbreath/WutheringData"
UPSTREAM_BRANCH = "master"
RAW_BASE = f"https://raw.githubusercontent.com/{UPSTREAM_REPO}/{UPSTREAM_BRANCH}"

# 只拉这 6 张表：9.2 MB，而非整个仓库的 853 MB
CORE_TABLES = {
    "RoleInfo": "ConfigDB/RoleInfo.json",
    "BaseProperty": "ConfigDB/BaseProperty.json",
    "WeaponConf": "ConfigDB/WeaponConf.json",
    "RolePropertyGrowth": "ConfigDB/RolePropertyGrowth.json",
    "WeaponPropertyGrowth": "ConfigDB/WeaponPropertyGrowth.json",
    "PropertyIndex": "ConfigDB/PropertyIndex.json",
}

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = ROOT / ".cache"
# 按游戏分目录，方便以后接入其他游戏
DATA_DIR = ROOT / "data" / "wuthering-waves"

# 万分制：数值 500 表示 5%，10000 表示 100%（或 ×1.0）
SCALE = 10000

# 枚举映射（已对照游戏内文本核实）
WEAPON_TYPES = {1: "长刃", 2: "迅刀", 3: "佩枪", 4: "臂铠", 5: "音感仪"}
ELEMENTS = {1: "冷凝", 2: "热熔", 3: "导电", 4: "气动", 5: "衍射", 6: "湮灭"}

# 武器副属性实际只用到这 7 个 PropertyIndex.Id，内建成可读名，
# 让数据自包含、不依赖运行时查 PropertyIndex
SUB_STAT_NAMES = {
    7: "攻击",
    8: "暴击率",
    9: "暴击伤害",
    11: "共鸣效率",
    10002: "生命值",
    10007: "攻击",
    10010: "防御",
}

# 突破断点等级：这些等级同时存在突破前/后两行，(Level, BreachLevel) 才是复合主键
BREACH_LEVELS = {20, 40, 50, 60, 70, 80}


# ---------------------------------------------------------------- 工具

def log(msg: str) -> None:
    print(msg, flush=True)


def fetch_json(path: str, *, offline: bool = False, retries: int = 3) -> Any:
    """拉取上游 JSON，带本地缓存。"""
    cache_file = CACHE_DIR / path.replace("/", "__")
    if cache_file.exists():
        log(f"  [cache] {path}")
        return json.loads(cache_file.read_text(encoding="utf-8"))

    if offline:
        raise FileNotFoundError(f"离线模式下缺少缓存：{path}（先联网跑一次）")

    url = f"{RAW_BASE}/{path}"
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            log(f"  [fetch] {path} (第 {attempt + 1} 次)")
            req = urllib.request.Request(url, headers={"User-Agent": "game-forward/build_data"})
            with urllib.request.urlopen(req, timeout=60) as resp:
                raw = resp.read()
            data = json.loads(raw)
            CACHE_DIR.mkdir(parents=True, exist_ok=True)
            cache_file.write_bytes(raw)
            return data
        except (urllib.error.URLError, json.JSONDecodeError, TimeoutError) as exc:
            last_err = exc
            time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"拉取 {path} 失败：{last_err}")


def pct(value: int | float | None) -> float | None:
    """万分制 → 小数。500 → 0.05"""
    if value is None:
        return None
    return round(value / SCALE, 6)


def sha256_of(payload: Any) -> str:
    blob = json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return "sha256:" + hashlib.sha256(blob.encode()).hexdigest()


# ---------------------------------------------------------------- 转换

def rows_of(table: Any) -> list[dict]:
    """统一取行。上游的表有的写成数组，有的写成 {"0": {...}} 形式，两种都要吃。"""
    if isinstance(table, list):
        return table
    return list(table.values())


def build_roles(role_info: Any, base_prop: Any) -> list[dict]:
    """角色静态信息 + 1 级基础面板。

    注意：RoleInfo.Name 是引用键（"RoleInfo_1402_Name"），不是字面量。
    这里直接丢弃它——名称由运行时从 MultiText 查，避免把库洛文案带进仓库。
    """
    base_by_id = {row["Id"]: row for row in rows_of(base_prop)}

    out: list[dict] = []
    for row in rows_of(role_info):
        # 只保留可获取的真实角色：
        #   RoleType=1 是普通共鸣者，RoleType=2 是试玩角色，3 是特殊/占位
        #   IsTrial=true 是活动试玩用的假角色（如 5001-5103），玩家永远不会拥有
        if row.get("RoleType") != 1 or row.get("IsTrial"):
            continue

        rid = row["Id"]
        base = base_by_id.get(row.get("PropertyId") or rid, {})

        weapon_type = row.get("WeaponType")
        element = row.get("ElementId")

        out.append({
            "id": rid,
            "weaponType": weapon_type,
            "weaponTypeName": WEAPON_TYPES.get(weapon_type),
            "element": element,
            "elementName": ELEMENTS.get(element),
            "rarity": row.get("QualityId"),
            "maxLevel": row.get("MaxLevel"),
            "breachId": row.get("BreachId"),
            # 1 级基础面板（万分制已归一化）
            "base": {
                "hp": base.get("LifeMax"),
                "atk": base.get("Atk"),
                "def": base.get("Def_"),
                "critRate": pct(base.get("Crit")),
                "critDmg": pct(base.get("CritDamage")),
                "energyRegen": pct(base.get("EnergyEfficiency")),
            },
        })
    out.sort(key=lambda x: x["id"])
    return out


def build_weapons(weapon_conf: Any, prop_index: Any, weapon_growth: Any) -> list[dict]:
    """武器静态信息 + 基础攻击 + 副属性。

    关键（实测确认）：
      - FirstPropId 的 Value 就是 1 级基础攻击力（如 47），不是"加成"
      - FirstCurve 是它对应的成长曲线 ID
      - 最终攻击 = FirstPropId.Value × curve(level, breach) / 10000
        例：47 × 125000 / 10000 = 587.5 → 五星 90 级约 587，符合游戏实际
      - SecondPropId 才是副属性（暴击率/攻击%等）
    """
    idx = {row["Id"]: row for row in rows_of(prop_index)}

    def stat(spec: dict | None) -> dict | None:
        if not spec or spec.get("Id") is None:
            return None
        meta = idx.get(spec["Id"], {})
        value = spec.get("Value")
        # 实测：IsRatio=true 时上游给的已经是小数（0.0255 = 2.55%），不要再除
        #        IsRatio=false 时是万分制（1080 = 10.8%），需要归一化
        if not spec.get("IsRatio") and meta.get("IsPercent"):
            value = pct(value)
        elif value is not None:
            value = round(value, 6)
        return {
            "key": meta.get("Key"),
            "name": SUB_STAT_NAMES.get(spec["Id"], meta.get("Key")),
            "value": value,
            "isPercent": bool(meta.get("IsPercent")),
        }

    # 各曲线在各等级的值，用于计算武器最终攻击
    curves_by_id: dict[int, dict[str, int]] = {}
    for row in rows_of(weapon_growth):
        cid = row["CurveId"]
        curves_by_id.setdefault(cid, {})[f"{row['Level']}:{row['BreachLevel']}"] = row["CurveValue"]

    out: list[dict] = []
    for row in rows_of(weapon_conf):
        if not row.get("IsShow", True):
            continue
        weapon_type = row.get("WeaponType")

        # 基础攻击：FirstPropId.Value × 曲线
        first = row.get("FirstPropId") or {}
        base_atk_lv1 = first.get("Value")
        curve_id = row.get("FirstCurve")
        curve = curves_by_id.get(curve_id, {})
        base_atk_90 = (
            round(base_atk_lv1 * curve["90:6"] / SCALE)
            if base_atk_lv1 is not None and "90:6" in curve
            else None
        )

        out.append({
            "id": row["ItemId"],
            "weaponType": weapon_type,
            "weaponTypeName": WEAPON_TYPES.get(weapon_type),
            "rarity": row.get("QualityId"),
            "resonLevelLimit": row.get("ResonLevelLimit"),
            # 基础攻击力（1 级与 90 级），伤害计算的核心输入
            "baseAtk": base_atk_lv1,
            "baseAtk90": base_atk_90,
            "atkCurveId": curve_id,
            # 副属性（原来的 FirstPropId 其实是攻击，真正的副词条是 SecondPropId）
            "subStat": stat(row.get("SecondPropId")),
        })
    out.sort(key=lambda x: x["id"])
    return out


def build_curves(role_growth: Any, weapon_growth: Any) -> dict:
    """成长曲线。

    关键结构（实测确认）：
      - RolePropertyGrowth: 96 行 = 90 个等级 + 6 个突破断点
        (Level, BreachLevel) 是复合主键，突破后同等级数值更高
      - WeaponPropertyGrowth: 按 CurveId 分组，每组 96 行
    最终面板 = 基础值 × 曲线值 / 10000
    """
    role_curve: dict[str, dict] = {}
    for row in rows_of(role_growth):
        key = f"{row['Level']}:{row['BreachLevel']}"
        role_curve[key] = {
            "hp": row.get("LifeMaxRatio"),
            "atk": row.get("AtkRatio"),
            "def": row.get("DefRatio"),
        }

    weapon_curves: dict[str, dict] = {}
    for row in rows_of(weapon_growth):
        cid = str(row["CurveId"])
        bucket = weapon_curves.setdefault(cid, {})
        bucket[f"{row['Level']}:{row['BreachLevel']}"] = row.get("CurveValue")

    return {
        "role": dict(sorted(role_curve.items(), key=lambda kv: tuple(int(x) for x in kv[0].split(":")))),
        "weapon": {
            cid: dict(sorted(v.items(), key=lambda kv: tuple(int(x) for x in kv[0].split(":"))))
            for cid, v in sorted(weapon_curves.items())
        },
    }


# ---------------------------------------------------------------- 校验

def validate(roles: list[dict], weapons: list[dict], curves: dict) -> None:
    """入库前校验。上游出问题时这里必须炸。"""
    errors: list[str] = []

    if not roles:
        errors.append("角色列表为空")
    if not weapons:
        errors.append("武器列表为空")

    # ID 唯一
    role_ids = [r["id"] for r in roles]
    if len(role_ids) != len(set(role_ids)):
        errors.append("角色 ID 有重复")
    weapon_ids = [w["id"] for w in weapons]
    if len(weapon_ids) != len(set(weapon_ids)):
        errors.append("武器 ID 有重复")

    # 枚举合法
    for r in roles:
        if r["weaponType"] not in WEAPON_TYPES:
            errors.append(f"角色 {r['id']} 武器类型非法：{r['weaponType']}")
        if r["element"] not in ELEMENTS:
            errors.append(f"角色 {r['id']} 属性非法：{r['element']}")

    # 数值范围（暴击率不可能超过 100%）
    for r in roles:
        crit = r["base"].get("critRate")
        if crit is not None and not (0 <= crit <= 1):
            errors.append(f"角色 {r['id']} 暴击率越界：{crit}")
        hp = r["base"].get("hp")
        if hp is not None and hp <= 0:
            errors.append(f"角色 {r['id']} 生命值非正：{hp}")

    # 曲线完整性：1–90 级必须齐全
    role_curve = curves["role"]
    for lv in range(1, 91):
        if not any(k.startswith(f"{lv}:") for k in role_curve):
            errors.append(f"角色曲线缺少等级 {lv}")
            break

    if errors:
        log("\n校验失败：")
        for e in errors:
            log(f"  - {e}")
        raise SystemExit(1)


# ---------------------------------------------------------------- 主流程

def main() -> int:
    parser = argparse.ArgumentParser(description="构建鸣潮派生数据集")
    parser.add_argument("--offline", action="store_true", help="只用缓存，不联网")
    parser.add_argument("--check", action="store_true", help="只校验已有产出")
    args = parser.parse_args()

    if args.check:
        return run_check()

    log("[1/4] 拉取上游核心表 ...")
    tables = {name: fetch_json(path, offline=args.offline) for name, path in CORE_TABLES.items()}

    log("[2/4] 转换 ...")
    roles = build_roles(tables["RoleInfo"], tables["BaseProperty"])
    weapons = build_weapons(tables["WeaponConf"], tables["PropertyIndex"], tables["WeaponPropertyGrowth"])
    curves = build_curves(tables["RolePropertyGrowth"], tables["WeaponPropertyGrowth"])
    log(f"  角色 {len(roles)} 个 / 武器 {len(weapons)} 把 / 角色曲线 {len(curves['role'])} 行")

    log("[3/4] 校验 ...")
    validate(roles, weapons, curves)
    log("  通过")

    log("[4/4] 写出 ...")
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    payload = {"roles": roles, "weapons": weapons, "curves": curves}

    for name, obj in payload.items():
        path = DATA_DIR / f"{name}.json"
        path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        log(f"  -> {path.relative_to(ROOT)}  {path.stat().st_size / 1024:.1f} KB")

    meta = {
        "schemaVersion": 1,
        "source": f"{UPSTREAM_REPO}@{UPSTREAM_BRANCH}",
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "rowCounts": {
            "roles": len(roles),
            "weapons": len(weapons),
            "roleCurveRows": len(curves["role"]),
            "weaponCurves": len(curves["weapon"]),
        },
        "checksum": sha256_of(payload),
        "notes": [
            "仅含事实性数值，不含库洛文案（名称由运行时查 MultiText）",
            "数值已从万分制归一化：500 -> 0.05",
            "面板 = base * curve(level,breachLevel) / 10000",
        ],
    }
    meta_path = DATA_DIR / "META.json"
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    log(f"  -> {meta_path.relative_to(ROOT)}")

    total = sum(p.stat().st_size for p in DATA_DIR.glob("*.json"))
    log(f"\n完成。数据总计 {total / 1024:.1f} KB")
    return 0


def run_check() -> int:
    """校验已有产出：重算 checksum，确认数据未被手工篡改。"""
    log("[check] 校验已有数据 ...")
    try:
        meta = json.loads((DATA_DIR / "META.json").read_text(encoding="utf-8"))
        payload = {
            name: json.loads((DATA_DIR / f"{name}.json").read_text(encoding="utf-8"))
            for name in ("roles", "weapons", "curves")
        }
    except FileNotFoundError as exc:
        log(f"  缺少文件：{exc}")
        return 1

    actual = sha256_of(payload)
    if actual != meta["checksum"]:
        log(f"  checksum 不匹配！\n    期望 {meta['checksum']}\n    实际 {actual}")
        return 1

    log(f"  checksum 一致：{actual[:24]}...")
    log(f"  角色 {len(payload['roles'])} / 武器 {len(payload['weapons'])}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
