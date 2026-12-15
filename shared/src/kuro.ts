/**
 * 库街区（KuroBBS）客户端。
 *
 * 从 scripts/probe_kurobbs.py 移植而来，逻辑保持一致：
 *   - 只做只读操作（绝不调用签到/抽卡/兑换等写接口）
 *   - 自动处理 b-at 令牌
 *   - 统一错误码
 *
 * 注意：这些是未公开的逆向接口，库洛可能随时改动。
 */

const BASE_URL = 'https://api.kurobbs.com'
const GAME_ID_WUWA = 3

/** 国服 / 国际服区服 ID，按 UID 首位推断 */
const SERVER_BY_UID_PREFIX: Record<number, string> = {
  1: '76402e5b20be2c39f095a152090afddc',
  2: '76402e5b20be2c39f095a152090afddc',
  3: '76402e5b20be2c39f095a152090afddc',
  4: '76402e5b20be2c39f095a152090afddc',
  5: '591d6af3a3090d8ea00d8f86cf6d7501', // America
  6: '6eb2a235b30d05efd77bedb5cf60999e', // Europe
  7: '86d52186155b148b5c138ceb41be9650', // Asia
  8: '919752ae5ea09c1ced910dd668a63ffb', // HMT
  9: '10cd7254d57e58ae560b15d51e34b4c8', // SEA
}

export const KuroCode = {
  OK: 200,
  TOKEN_INVALID: 220,
  ROLE_MISMATCH: 10900,
  NOT_BOUND: 6001,
} as const

export class KuroError extends Error {
  readonly code: number

  constructor(code: number, message: string) {
    super(`[${code}] ${message}`)
    this.name = 'KuroError'
    this.code = code
  }

  /** token 失效，需要引导用户重新授权 */
  get isTokenInvalid(): boolean {
    return this.code === KuroCode.TOKEN_INVALID
  }
}

export function guessServerId(playerId: string | number): string {
  const first = String(playerId).trim()[0]
  const server = SERVER_BY_UID_PREFIX[Number(first)]
  if (!server) throw new Error(`无法从 UID ${playerId} 推断区服，请手动指定 serverId`)
  return server
}

/** 账号绑定的游戏角色 */
export interface BoundRole {
  userId: number
  gameId: number
  serverId: string
  serverName: string
  roleId: string
  roleName: string
  gameLevel: string
  roleNum: number
}

/** 玩家拥有的角色（roleData 返回） */
export interface OwnedRole {
  roleId: number
  roleName: string
  level: number
  starLevel: number
  attributeId: number
  attributeName: string
  weaponTypeId: number
  weaponTypeName: string
  roleIconUrl: string
  rolePicUrl: string
  acronym: string
}

export interface RoleData {
  roleList: OwnedRole[]
  showToGuest: boolean
}

/** 角色详情中的武器 */
export interface RoleWeaponDetail {
  weaponId: number
  weaponName: string
  weaponType: number
  weaponStarLevel: number
  weaponIcon: string
}

export interface RoleWeaponData {
  weapon: RoleWeaponDetail
  level: number
  /** 精炼等级 0–5 */
  resonLevel: number
}

export interface RoleDetail {
  role: OwnedRole
  level: number
  chainList: { name: string; order: number; unlocked: boolean }[]
  weaponData: RoleWeaponData
  phantomData: {
    cost: number
    equipPhantomList: (null | { cost: number; quality: number; level: number })[]
  }
  skillList: { skill: { type: string; name: string }; level: number }[]
}

interface KuroResponse<T> {
  code: number
  msg: string
  data?: T
  success?: boolean
}

export interface KuroClientOptions {
  token: string
  /** 请求间隔（毫秒），避免触发风控 */
  delayMs?: number
  /** 注入 fetch，便于测试 */
  fetchImpl?: typeof fetch
}

export class KuroClient {
  private readonly token: string
  private readonly delayMs: number
  private readonly fetchImpl: typeof fetch
  private lastCall = 0
  private readonly bAtCache = new Map<string, string>()

  constructor(opts: KuroClientOptions) {
    this.token = opts.token
    this.delayMs = opts.delayMs ?? 800
    this.fetchImpl = opts.fetchImpl ?? fetch
  }

  // ---------- 底层 ----------

  private async throttle(): Promise<void> {
    const elapsed = Date.now() - this.lastCall
    if (elapsed < this.delayMs) {
      await new Promise((r) => setTimeout(r, this.delayMs - elapsed))
    }
    this.lastCall = Date.now()
  }

  private async post<T>(
    path: string,
    body: Record<string, string | number>,
    opts: { withBAt?: string; needToken?: boolean } = {},
  ): Promise<T> {
    await this.throttle()

    const headers: Record<string, string> = {
      source: 'android',
      // devCode 服务端不校验，任意值即可
      devCode: '073A9EFAC18FC50616DD15808DAE719DBCB904B7',
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'okhttp/3.11.0',
    }
    if (opts.needToken !== false) {
      headers.token = this.token
      headers.Cookie = `user_token=${this.token}`
    }
    if (opts.withBAt) headers['b-at'] = opts.withBAt

    const res = await this.fetchImpl(`${BASE_URL}${path}`, {
      method: 'POST',
      headers,
      body: new URLSearchParams(
        Object.entries(body).map(([k, v]) => [k, String(v)]),
      ).toString(),
    })

    if (!res.ok) {
      throw new KuroError(res.status, `HTTP ${res.status}`)
    }

    let payload: KuroResponse<T>
    try {
      payload = (await res.json()) as KuroResponse<T>
    } catch {
      throw new KuroError(-1, '响应不是 JSON')
    }

    if (payload.code !== KuroCode.OK) {
      throw new KuroError(payload.code, payload.msg ?? '未知错误')
    }
    return payload.data as T
  }

  /**
   * akiBox 系列把 data 又包了一层 JSON 字符串，需要二次解析。
   */
  private static parseMaybeString<T>(data: unknown): T {
    if (typeof data === 'string') {
      try {
        return JSON.parse(data) as T
      } catch {
        return data as T
      }
    }
    return data as T
  }

  // ---------- 业务 ----------

  /** 账号绑定的游戏角色（拿 UID / serverId） */
  async listBoundRoles(): Promise<BoundRole[]> {
    const data = await this.post<BoundRole[]>('/gamer/role/list', { gameId: GAME_ID_WUWA })
    return (data ?? []).filter((r) => r.gameId === GAME_ID_WUWA)
  }

  /** 换 akiBox 系列需要的 b-at 令牌 */
  async requestBAt(playerId: string, serverId: string): Promise<string> {
    const cached = this.bAtCache.get(playerId)
    if (cached) return cached

    const raw = await this.post<unknown>('/aki/roleBox/requestToken', {
      gameId: GAME_ID_WUWA,
      roleId: playerId,
      serverId,
    })
    const parsed = KuroClient.parseMaybeString<{ accessToken?: string }>(raw)
    const token = parsed?.accessToken
    if (!token) throw new KuroError(-1, 'requestToken 未返回 accessToken')

    this.bAtCache.set(playerId, token)
    return token
  }

  private async aki<T>(
    endpoint: string,
    playerId: string,
    serverId: string,
    extra: Record<string, string | number> = {},
  ): Promise<T> {
    const bAt = await this.requestBAt(playerId, serverId)
    const raw = await this.post<unknown>(
      `/aki/roleBox/akiBox/${endpoint}`,
      { gameId: GAME_ID_WUWA, roleId: playerId, serverId, ...extra },
      { withBAt: bAt },
    )
    return KuroClient.parseMaybeString<T>(raw)
  }

  /** 强制服务端刷新账号数据（快照接口，新数据不会立刻生效） */
  async refresh(playerId: string, serverId: string): Promise<unknown> {
    return this.aki('refreshData', playerId, serverId)
  }

  /** 玩家拥有的角色列表 */
  async getRoleData(playerId: string, serverId: string): Promise<RoleData> {
    return this.aki<RoleData>('roleData', playerId, serverId)
  }

  /** 单个角色的详细出装（武器 / 声骸 / 共鸣链 / 技能） */
  async getRoleDetail(
    playerId: string,
    serverId: string,
    charId: number,
  ): Promise<RoleDetail> {
    return this.aki<RoleDetail>('getRoleDetail', playerId, serverId, {
      id: charId,
      channelId: 19,
      countryCode: 1,
    })
  }

  /** 声骸收集进度 */
  async getCalabash(playerId: string, serverId: string): Promise<unknown> {
    return this.aki('calabashData', playerId, serverId, { channelId: 19, countryCode: 1 })
  }
}
