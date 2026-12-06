import { syncSource, paths } from './paths.mjs'

const target = syncSource()
console.log(`已同步源码: ${paths.sourceDir} -> ${target}`)
