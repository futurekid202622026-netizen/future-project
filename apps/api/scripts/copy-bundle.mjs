import { cpSync, copyFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const distDir = resolve(import.meta.dirname, '../dist')
const apiDir = resolve(import.meta.dirname, '../api')

mkdirSync(apiDir, { recursive: true })
// Copy entire dist directory into api so all chunks, assets, and maps exist in api/
cpSync(distDir, apiDir, { recursive: true })
// Ensure api/index.js exists and is the main server handler
copyFileSync(resolve(distDir, 'server.js'), resolve(apiDir, 'index.js'))
console.log('[bundle] Copied all dist files and chunks to api/ for Vercel')
