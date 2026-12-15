/**
 * 派生数据加载（服务端）。
 *
 * 与前端不同，API 在运行时从磁盘读取 data/wuthering-waves/，
 * 这样更新数据不需要重新构建前端。
 */

import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Curves, DataMeta, GameData, Role, Weapon } from '@game-forward/shared'

const HERE = path.dirname(fileURLToPath(import.meta.url))

/** 仓库根目录：从 api/src 或 api/dist 往上两级 */
const REPO_ROOT = path.resolve(HERE, '../..')
const DATA_DIR = path.join(REPO_ROOT, 'data', 'wuthering-waves')

async function readJson<T>(file: string): Promise<T> {
  const full = path.join(DATA_DIR, file)
  if (!existsSync(full)) {
    throw new Error(`数据文件缺失：${full}\n先运行 python scripts/build_data.py`)
  }
  return JSON.parse(await readFile(full, 'utf8')) as T
}

let cache: GameData | null = null

/** 加载游戏数据（进程内缓存） */
export async function loadGameData(): Promise<GameData> {
  if (cache) return cache
  const [roles, weapons, curves, meta] = await Promise.all([
    readJson<Role[]>('roles.json'),
    readJson<Weapon[]>('weapons.json'),
    readJson<Curves>('curves.json'),
    readJson<DataMeta>('META.json'),
  ])
  cache = { roles, weapons, curves, meta }
  return cache
}

export { DATA_DIR }
