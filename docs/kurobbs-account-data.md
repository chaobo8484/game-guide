# 鸣潮：如何拿到「玩家拥有的角色 / 武器」

> 调研时间：2026-12-15。数据来源为社区逆向整理的库街区接口文档 + 多个开源实现的实际调用代码，
> 并对 `api.kurobbs.com` 做了存活探测（无 token 情况下验证了哪些端点真实存在）。

## 0. 先厘清两件完全不同的事

你的工具其实要碰两套数据，它们的来源和稳定性差别很大：

| 数据类型 | 例子 | 来源 | 是否需要玩家授权 |
| --- | --- | --- | --- |
| **静态图鉴数据** | 某角色 90 级面板、武器基础攻击、声骸套装效果、词条数值 | 库街区 WIKI（`wiki.kurobbs.com`）、hakush、各类 wiki 站 | 不需要 |
| **玩家账号数据** | 我拥有哪些角色、角色多少级、带了什么武器、什么声骸 | **库街区 APP 接口**（`api.kurobbs.com`，需登录 token） | 需要 |

你说的"角色属性、装备数据都能获取"，是上表第一行；而你缺的"玩家拥有哪些角色/武器"，是第二行。
好消息：**角色能拿到，而且是完整的**。坏消息：**武器只能拿到"已装备的那一把"，拿不到完整武器背包**。

---

## 1. 结论速览

| 目标 | 可行性 | 接口 |
| --- | --- | --- |
| 我拥有哪些角色 + 每个角色的等级/星级/属性/武器类型 | ✅ **完全可行** | `POST /aki/roleBox/akiBox/roleData` |
| 每个角色的详细数据（等级、共鸣链、已装备武器、已装备 5 个声骸、技能等级） | ✅ **完全可行** | `POST /aki/roleBox/akiBox/getRoleDetail` |
| 每个角色**已装备**的武器（武器 ID、等级、精炼/共鸣链数） | ✅ 可行 | 同上，`weaponData` 字段 |
| 我拥有的**全部武器背包**（包括没装上的） | ⚠️ **拿不到** | 库街区没有这个接口 |
| 声骸图鉴收集进度 | ✅ 可行 | `POST /aki/roleBox/akiBox/calabashData` |
| 补全武器池（替代方案） | 🔶 部分可行 | 抽卡记录接口，但只有近 6 个月 |

**核心判断**：你的"按玩家实际拥有角色/武器推荐出装"这个产品逻辑，用 `roleData` + `getRoleDetail`
已经能做到 **80%**——角色维度是完整的。武器维度会有缺口，需要靠"抽卡记录 + 本地扫描 + 手动补充"三者之一补齐。

---

## 2. 完整调用链（鸣潮 / 国服）

### Step 1. 拿 token

两种方式，二选一：

- **抓包（推荐给个人工具）**：手机装库街区 APP 并登录，用 HttpCanary / Stream 抓一条发往
  `api.kurobbs.com` 的请求，复制请求头里的 `token` 值。
- **短信验证码登录（推荐给正式产品）**：
  `POST /user/getSmsCode` → `POST /user/sdkLogin`（body：`code`、`mobile`、`devCode`、`gameList=`），
  响应 `data.token`。

⚠️ 注意几个坑：
- **APP 端 token 是单点登录**，重新登录会让旧 token 失效。所以你的服务端不能"帮用户重新登录"，
  只能存用户自己抓的 token，过期了让用户重新授权。
- Web 端 token（`sdkLoginForH5`）**不能**调 APP 端接口，反之亦然。上面这些接口都是 APP 端。
- token 有效期较短（通常数天到数周），必须有失效检测 + 引导重新授权。

### Step 2. 拿到游戏角色（UID / 区服）

```
POST https://api.kurobbs.com/gamer/role/list
body: gameId=3        # 战双=2, 鸣潮=3
```

返回 `data[]`，每条里你需要三个字段：

- `roleId`：游戏 UID（如 `101812955`），后面所有接口都用它
- `serverId`：区服 ID（国服 = `76402e5b20be2c39f095a152090afddc`）
- `roleName` / `gameLevel` / `roleNum`（角色数量，可用来校验）

一个库街区账号可以绑定多个鸣潮角色，正常要遍历。

### Step 3. 换 `b-at` 令牌（关键，很多教程没写）

`akiBox` 系列接口除了 `token`，还需要一个 `b-at` 请求头：

```
POST https://api.kurobbs.com/aki/roleBox/requestToken
body: gameId=3&roleId={UID}&serverId={serverId}
→ data.accessToken  → 作为后续请求的 b-at 头
```

`b-at` 是按 (game, UID) 维度缓存的，换角色要重新换。

### Step 4. 强制刷新（可选但建议）

库街区的账号数据是**快照**，不是实时的。用户刚抽完卡/升级完，接口可能还是旧数据：

```
POST https://api.kurobbs.com/aki/roleBox/akiBox/refreshData
body: gameId=3&roleId={UID}&serverId={serverId}
```

调用后稍等几秒再读。**产品上必须给用户一个"刷新数据"按钮**，否则会收到"我明明有 XX 角色"的投诉。

### Step 5. 拿角色列表（你的核心诉求）⭐

```
POST https://api.kurobbs.com/aki/roleBox/akiBox/roleData
body: gameId=3&roleId={UID}&serverId={serverId}
```

响应结构（`data` 是**字符串**，要再 `JSON.parse` 一次）：

```jsonc
{
  "code": 200,
  "data": "{\"roleList\":[...],\"showToGuest\":true}"   // ← 注意是字符串
}
```

`roleList[]` 每个元素：

| 字段 | 含义 |
| --- | --- |
| `roleId` | 角色 ID（如 1204），**注意与玩家的 UID 同名不同义** |
| `roleName` | 角色名 |
| `level` | 角色等级 |
| `starLevel` | 星级（4/5 星） |
| `attributeId` / `attributeName` | 属性（冷凝/热熔/导电/气动/衍射/湮灭） |
| `weaponTypeId` / `weaponTypeName` | 武器类型（长刃/迅刀/佩枪/臂铠/音感仪） |
| `roleIconUrl` / `rolePicUrl` | 头像 / 立绘 |
| `acronym` | 拼音缩写（做搜索/别名很好用） |

**这一个接口就解决了"我拥有哪些角色"。** 顺带还能拿到等级和星级，做推荐时可以直接过滤
"没练的角色"。

### Step 6. 拿单个角色的详细出装 ⭐

```
POST https://api.kurobbs.com/aki/roleBox/akiBox/getRoleDetail
body: gameId=3&roleId={UID}&serverId={serverId}&id={角色ID}&channelId=19&countryCode=1
```

（`countryCode`：煌珑=1，黑海岸=900，黎那汐塔=3；`channelId` 固定 19）

响应 `data`（同样是字符串）关键字段：

```jsonc
{
  "role": { "roleId": 1204, "roleName": "忌炎", ... },
  "level": 90,
  "chainList": [ { "name": "...", "order": 1, "unlocked": true } ],   // 共鸣链解锁情况
  "weaponData": {
    "level": 90,
    "resonLevel": 1,              // 精炼等级（0-5），出装推荐必须用
    "weapon": {
      "weaponId": 21020064,
      "weaponName": "时和岁稔",
      "weaponType": 1,
      "weaponStarLevel": 5,
      "weaponIcon": "https://...",
      "weaponEffectName": "...",
      "effectDescription": "..."
    }
  },
  "phantomData": {
    "cost": 12,
    "equipPhantomList": [ { "phantomProp": {...}, "cost": 4, "quality": 5, "level": 25, "fetterDetail": {...} } ]
  },
  "skillList": [ { "skill": { "type": "...", "name": "..." }, "level": 10 } ]
}
```

**这就是"装备"维度的答案**：每个角色当前装了什么武器（含精炼）、什么 5 件声骸、技能加点。
对"给玩家推荐最合适的出装"来说，这其实比"完整武器背包"更有用——因为你要推荐的是
**这个角色身上该换什么**，而现状只需要知道当前这套是什么。

`equipPhantomList` 里会有 `null` 元素（空槽位），解析时要过滤。

### Step 7. 声骸收集进度（可选）

```
POST https://api.kurobbs.com/aki/roleBox/akiBox/calabashData
body: gameId=3&roleId={UID}&serverId={serverId}&channelId=19&countryCode=1
```

返回数据坞等级、可捕获品质、总费用、`phantomList`（每个声骸的最高星级）——可以用来做
"你还没刷到 XX 套装的金色声骸"这类提示。

---

## 3. 武器背包的缺口，怎么补

库街区**没有**"全部武器列表"接口。这是产品设计的硬约束，必须选一条补法：

### 方案 A：抽卡记录（成本最低，覆盖不全）

```
POST https://gmserver-api.aki-game2.com/gacha/record/query     # 国服
body(JSON): {
  "playerId": "{UID}",
  "recordId": "{从抽卡链接里拿}",
  "cardPoolType": 1..6,
  "serverId": "{serverId}",
  "languageCode": "zh-Hans",
  "cardPoolId": ""
}
```

- `recordId` 需要用户从游戏内"唤取记录"页面的 URL 里拿（`record_id` 参数），一次性配置。
- `resourceId >= 100000` 是武器，否则是角色。
- **限制：只有近约 6 个月的记录**，且只包含"抽到的"，不包含常驻商店/活动送的。
- 好处：能拿到武器 ID，再和你已有的静态武器图鉴 join 就能算出玩家可能拥有哪些武器。

### 方案 B：客户端本地扫描（覆盖最全，成本最高）

游戏客户端有完整背包数据。可行路径：
- **内存读取**：直接读进程内存（技术上可行，但属于外挂行为，**合规风险极高，不建议**）
- **截图 OCR**：模拟开源项目 [WuWa_Inventory_Kamera](https://github.com/Psycho-Marcus/WuWa_Inventory_Kamera)
  的做法——自动翻页 + OCR 识别武器/声骸背包，输出 JSON。用户本地跑，不上传敏感数据。
- 这条路是"把工具做成桌面端"才划算，纯 Web 服务做不了。

### 方案 C：让用户手动勾选（最省事，体验最差但最稳）

首次使用时展示全武器图鉴，让用户勾选自己有的。配合"角色身上已装备的武器"做自动预填，
实际只需要用户补少量。**MVP 强烈建议先用这个**，把推荐算法跑通再谈数据获取。

> 我的建议：**A + C 组合**。用 A 自动预填，用 C 兜底，别一开始就碰 B。

---

## 4. 实现层面的坑（都是踩过的）

1. **`data` 是字符串**。`akiBox/*` 系列返回的 `data` 是 JSON 字符串，需要二次解析。很多实现踩这个坑。
2. **错误码不统一**：
   - `code: 200` 成功
   - `code: 220` token 失效 / 缺失 → 引导重新授权
   - `code: 10900` "角色查询失败，请重新选择角色" → `roleId`/`serverId` 不匹配（最常见）
   - `code: 10902` 被 KuroNet 当作"可接受"处理（数据刷新中）
   - `code: 6001` 该角色未绑定 / 无数据
3. **`roleId` 一词两义**：`/gamer/role/list` 里是玩家 UID，`roleData` 里是角色 ID。
   代码里务必用 `playerId` / `charId` 区分命名。
4. **请求头要齐**。`akiBox` 系列需要：`source: android`、`token`、`Cookie: user_token={token}`、
   `b-at`、`Content-Type: application/x-www-form-urlencoded`。`devCode` 填任意值即可（不校验）。
5. **国服 / 国际服区服不同**。`serverId` 可以从 UID 首位推断（KuroNet 的映射表）：

   | UID 首位 | 区服 | serverId |
   | --- | --- | --- |
   | 1–4 | 国服 | `76402e5b20be2c39f095a152090afddc` |
   | 5 | 美服 | `591d6af3a3090d8ea00d8f86cf6d7501` |
   | 6 | 欧服 | `6eb2a235b30d05efd77bedb5cf60999e` |
   | 7 | 亚服 | `86d52186155b148b5c138ceb41be9650` |
   | 8 | 港澳台 | `919752ae5ea09c1ced910dd668a63ffb` |
   | 9 | 东南亚 | `10cd7254d57e58ae560b15d51e34b4c8` |

6. **数据非实时**。这是快照接口，必须设计"刷新"交互，并在 UI 上标注数据时间。
7. **有风控**。高频调用会触发 `code: 220` 但 `success: false` 的情况（表现为"假 token 失效"）。
   请做请求节流 + 缓存，别每次打开页面都全量拉。
8. **别把 token 明文存前端**。token 等价于库街区账号凭证。

---

## 5. 合规提醒（务必看）

- 这些是**未公开的逆向接口**，库洛可以随时改动或封禁，历史上已多次变更域名和鉴权方式。
  架构上要能"一键降级到手动模式"。
- 请求频率、User-Agent 伪装属于灰色地带。**只读数据、低频、不模拟签到/抽卡等写操作**，
  风险会低很多。绝对不要碰任何"写"接口（签到、抽卡、兑换）。
- 商业化前建议评估《库街区用户协议》相关条款。至少要做到：用户明确授权、token 加密存储、
  提供删除数据的入口。

---

## 6. 给你的落地建议

按这个顺序做，每一步都能独立验证：

1. **先用 API 验证**：启动服务后调 `POST /api/player/roles`（body 带 `token`），
   确认 `roleData` 和 `getRoleDetail` 能出数据。
   这是整件事的可行性闸门，**先确认再动工**。客户端实现在 `shared/src/kuro.ts`。
2. 把返回的 `roleList` + `getRoleDetail` 落成本地 JSON/SQLite，作为"玩家档案"。
3. 用静态图鉴数据（你已有的那部分）做 join，得到"角色 → 可用武器池 → 推荐出装"。
4. 武器缺口先用"手动勾选 + 抽卡记录预填"补，不要一开始就做 OCR。
5. 推荐算法先做**规则版**（按武器类型 + 星级 + 属性匹配），别急着上模型。

---

## 7. 参考资料

- [TomyJan/Kuro-API-Collection](https://github.com/TomyJan/Kuro-API-Collection) — 库街区接口逆向文档（最权威的中文来源）
- [PaiGramTeam/KuroNet](https://github.com/PaiGramTeam/KuroNet) — 完整的 Python 客户端 + Pydantic 模型，
  `src/kuronet/models/mc/chronicle/role.py` 就是 `roleData` / `getRoleDetail` 的响应模型，可直接抄字段定义
- [Wuthery/kuro.py](https://github.com/Wuthery/kuro.py) — 抽卡记录接口的实现参考
- [TomyJan/Yunzai-Kuro-Plugin](https://github.com/TomyJan/Yunzai-Kuro-Plugin) — 接口 URL 与请求头的集中映射
- [Psycho-Marcus/WuWa_Inventory_Kamera](https://github.com/Psycho-Marcus/WuWa_Inventory_Kamera) — 本地扫描（OCR）方案参考
