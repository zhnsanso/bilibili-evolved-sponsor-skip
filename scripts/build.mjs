import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { paths, syncSource } from './paths.mjs'

const quote = value => `"${value.replace(/"/g, '\\"')}"`

syncSource()

const tsxPath = join(
  paths.beRoot,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'tsx.cmd' : 'tsx',
)
if (!existsSync(tsxPath)) {
  throw new Error(
    `找不到 BE 的 tsx: ${tsxPath}\n请先在 ${paths.beRoot} 安装依赖 (pnpm install).`,
  )
}

const runnerPath = join(paths.beRoot, '.sponsor-skip-build.ts')
const runner = `import webpack from 'webpack'
import { buildByEntry } from './registry/webpack/config'

const config = buildByEntry({
  src: './registry/lib/components/',
  type: 'component',
  entry: './registry/lib/components/video/player/sponsor-skip/index.ts',
  mode: 'production',
})

const compiler = webpack(config as any)
compiler.run((error, stats) => {
  const finish = (code: number) => {
    compiler.close(() => process.exit(code))
  }
  if (error) {
    console.error(error)
    finish(1)
    return
  }
  if (!stats) {
    console.error('webpack 没有返回编译结果.')
    finish(1)
    return
  }
  console.log(stats.toString({ colors: true, assets: true, chunks: false, modules: false }))
  finish(stats.hasErrors() ? 1 : 0)
})
`

writeFileSync(runnerPath, runner, 'utf8')
try {
  const command = `${quote(tsxPath)} ${quote(runnerPath)}`
  const result = spawnSync(command, {
    cwd: paths.beRoot,
    stdio: 'inherit',
    shell: true,
    env: process.env,
  })
  if (result.status !== 0) {
    process.exitCode = result.status ?? 1
    throw new Error('组件构建失败.')
  }
} finally {
  rmSync(runnerPath, { force: true })
}

if (!existsSync(paths.builtFile)) {
  throw new Error(`构建产物不存在: ${paths.builtFile}`)
}

mkdirSync(dirname(paths.localOutputFile), { recursive: true })
copyFileSync(paths.builtFile, paths.localOutputFile)
const size = statSync(paths.localOutputFile).size
console.log(`构建完成: ${paths.localOutputFile} (${(size / 1024).toFixed(1)} KiB)`)
