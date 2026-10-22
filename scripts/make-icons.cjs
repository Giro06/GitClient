// Renders build/icon.svg to build/icon.png (1024), build/icon.icns (macOS) and build/icon.ico (Windows).
// Run with: npx electron scripts/make-icons.cjs
const { app, BrowserWindow } = require('electron')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

const root = path.join(__dirname, '..')
const svg = fs.readFileSync(path.join(root, 'build/icon.svg'), 'utf8')

async function render(win, size) {
  await win.setContentSize(size, size)
  const html = `<html><head><style>html,body{margin:0;background:transparent}</style></head><body>${svg.replace('width="1024" height="1024"', `width="${size}" height="${size}"`)}</body></html>`
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
  await new Promise((r) => setTimeout(r, 150))
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size })
  return img.resize({ width: size, height: size }).toPNG()
}

/** ICO with embedded PNG images (supported since Windows Vista). */
function ico(pngs) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(pngs.length, 4)
  const dir = Buffer.alloc(16 * pngs.length)
  let offset = 6 + dir.length
  pngs.forEach(({ size, data }, i) => {
    const o = i * 16
    dir.writeUInt8(size >= 256 ? 0 : size, o)
    dir.writeUInt8(size >= 256 ? 0 : size, o + 1)
    dir.writeUInt16LE(1, o + 4)
    dir.writeUInt16LE(32, o + 6)
    dir.writeUInt32LE(data.length, o + 8)
    dir.writeUInt32LE(offset, o + 12)
    offset += data.length
  })
  return Buffer.concat([header, dir, ...pngs.map((p) => p.data)])
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, frame: false, transparent: true, backgroundColor: '#00000000', webPreferences: { offscreen: true } })
  const out = (f) => path.join(root, 'build', f)
  fs.writeFileSync(out('icon.png'), await render(win, 1024))

  const icoSizes = [16, 24, 32, 48, 64, 128, 256]
  const pngs = []
  for (const s of icoSizes) pngs.push({ size: s, data: await render(win, s) })
  fs.writeFileSync(out('icon.ico'), ico(pngs))

  if (process.platform === 'darwin') {
    const set = fs.mkdtempSync(path.join(os.tmpdir(), 'gc-icon-')) + '/icon.iconset'
    fs.mkdirSync(set)
    for (const s of [16, 32, 128, 256, 512]) {
      fs.writeFileSync(`${set}/icon_${s}x${s}.png`, await render(win, s))
      fs.writeFileSync(`${set}/icon_${s}x${s}@2x.png`, await render(win, s * 2))
    }
    execFileSync('iconutil', ['-c', 'icns', set, '-o', out('icon.icns')])
  }
  app.quit()
})
