"""数据完整性自检：确认关键字段都在，且数值合理。"""

import io
import json

D = "data/wuthering-waves"
roles = json.load(io.open(f"{D}/roles.json", encoding="utf-8"))
weapons = json.load(io.open(f"{D}/weapons.json", encoding="utf-8"))
curves = json.load(io.open(f"{D}/curves.json", encoding="utf-8"))

ok = True


def check(cond, msg):
    global ok
    print(("  [OK]   " if cond else "  [FAIL] ") + msg)
    if not cond:
        ok = False


print("=== 角色 ===")
check(len(roles) == 50, f"角色数 50（实际 {len(roles)}）")
check(all(r["base"]["hp"] for r in roles), "所有角色都有生命值")
check(all(r["base"]["atk"] for r in roles), "所有角色都有攻击力")
check(all(r["base"]["def"] for r in roles), "所有角色都有防御力")
check(all(r["elementName"] for r in roles), "所有角色都有属性名")
check(all(r["weaponTypeName"] for r in roles), "所有角色都有武器类型")
check(
    all(0 < r["base"]["critRate"] <= 1 for r in roles),
    "暴击率都在合理范围",
)
# 确认没有试玩/占位角色混进来
check(
    all(1000 <= r["id"] < 5000 for r in roles),
    "无试玩角色（ID 都 < 5000）",
)

print()
print("=== 武器 ===")
check(len(weapons) == 112, f"武器数 112（实际 {len(weapons)}）")
check(all(w["baseAtk"] for w in weapons), "所有武器都有基础攻击力")
check(all(w["baseAtk90"] for w in weapons), "所有武器都有 90 级攻击力")
# 1–2 星武器 90 级约 250–275，五星最高约 675，区间放宽到 200–800
check(
    all(200 <= w["baseAtk90"] <= 800 for w in weapons),
    "90 级攻击力都在 200–800 合理区间",
)
check(all(w["weaponTypeName"] for w in weapons), "所有武器都有类型名")
check(all(w["subStat"] for w in weapons), "所有武器都有副属性")

print()
print("=== 曲线 ===")
check(len(curves["role"]) == 96, f"角色曲线 96 行（实际 {len(curves['role'])}）")
check("90:6" in curves["role"], "有 90 级满破点")
check("1:0" in curves["role"], "有 1 级起点")
check(len(curves["weapon"]) == 2, "武器曲线 2 组")

print()
print("=== 数值抽样 ===")
w5 = [w for w in weapons if w["rarity"] == 5][:3]
for w in w5:
    print(f"  {w['id']} {w['weaponTypeName']} Lv90攻击={w['baseAtk90']} "
          f"副属性={w['subStat']['name']} {w['subStat']['value']}")

c = curves["role"]["90:6"]
r = next(x for x in roles if x["id"] == 1301)
print(f"  卡卡罗 90级 HP={round(r['base']['hp'] * c['hp'] / 10000)} "
      f"ATK={round(r['base']['atk'] * c['atk'] / 10000)}")

print()
print("结论:", "全部通过" if ok else "有失败项")
raise SystemExit(0 if ok else 1)
