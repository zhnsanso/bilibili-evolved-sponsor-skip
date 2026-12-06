import {
  cpSync,
  existsSync,
  mkdirSync,
  rmSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const defaultBeRoot = resolve(repoRoot, '..', 'Bilibili-Evolved')
const beRoot = resolve(process.env.BE_DIR || defaultBeRoot)
const featureId = 'video/player/sponsor-skip'

export const paths = {
  repoRoot,
  beRoot,
  sourceDir: join(repoRoot, 'src'),
  targetDir: join(beRoot, 'registry/lib/components', featureId),
  builtFile: join(beRoot, 'registry/dist/components', `${featureId}.js`),
  localOutputFile: join(repoRoot, 'registry/dist/components', `${featureId}.js`),
}

export const syncSource = () => {
  if (!existsSync(join(beRoot, 'registry/lib/components'))) {
    throw new Error(
      `找不到 Bilibili-Evolved 仓库: ${beRoot}\n请设置 BE_DIR 指向 Bilibili-Evolved 的克隆目录.`,
    )
  }
  if (!existsSync(paths.sourceDir)) {
    throw new Error(`找不到源码目录: ${paths.sourceDir}`)
  }

  rmSync(paths.targetDir, { recursive: true, force: true })
  mkdirSync(dirname(paths.targetDir), { recursive: true })
  cpSync(paths.sourceDir, paths.targetDir, { recursive: true })
  return paths.targetDir
}
