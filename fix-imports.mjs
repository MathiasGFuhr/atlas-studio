import fs from 'node:fs'
import path from 'node:path'

function fixImports(filePath) {
  let content = fs.readFileSync(filePath, 'utf-8')
  let changed = false

  // Calculate relative path to src/main/electron.ts
  const relPath = path.relative(path.dirname(filePath), path.join('src', 'main', 'electron.ts'))
  const importPath = relPath.replace(/\\/g, '/').replace(/\.ts$/, '')

  // Replace all './electron' with correct relative path
  const newContent = content.replace(/from ['"]\.\/electron['"]/g, `from '${importPath}'`)

  if (newContent !== content) {
    fs.writeFileSync(filePath, newContent, 'utf-8')
    console.log('Fixed:', filePath, '->', importPath)
  }
}

function walkDir(dir) {
  for (const file of fs.readdirSync(dir)) {
    const fullPath = path.join(dir, file)
    const stat = fs.statSync(fullPath)
    if (stat.isDirectory()) {
      walkDir(fullPath)
    } else if (file.endsWith('.ts') && !file.endsWith('.d.ts')) {
      fixImports(fullPath)
    }
  }
}

walkDir('src/main')
console.log('Done!')