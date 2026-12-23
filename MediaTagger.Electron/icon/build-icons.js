// Renders the raster icons from icon.svg and icon-small.svg. The results are committed;
// run `npm run icons` in MediaTagger.Electron after changing either drawing.
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const path = require('path')

const PUBLIC = path.join(__dirname, '../../mediaTagger.client/public')
const MARK = fs.readFileSync(path.join(__dirname, 'icon.svg'), 'utf8')
const SMALL_MARK = fs.readFileSync(path.join(__dirname, 'icon-small.svg'), 'utf8')
const SMALL_MAX = 24
const TILE = '#1a1a1a'

let page

/** Draws the mark on a square canvas. `scale` is how much of the square it fills. */
async function render(size, { scale = 1, background = '' } = {}) {
  const svg = size <= SMALL_MAX ? SMALL_MARK : MARK
  const drawn = Math.round(size * scale)
  const sized = svg.replace('<svg ', `<svg width="${drawn}" height="${drawn}" `)
  const { png, rgba } = await page.webContents.executeJavaScript(`(async () => {
    const image = new Image()
    image.src = 'data:image/svg+xml,' + encodeURIComponent(${JSON.stringify(sized)})
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = ${size}
    const ctx = canvas.getContext('2d')
    if (${JSON.stringify(background)}) {
      ctx.fillStyle = ${JSON.stringify(background)}
      ctx.fillRect(0, 0, ${size}, ${size})
    }
    ctx.drawImage(image, ${Math.floor((size - drawn) / 2)}, ${Math.floor((size - drawn) / 2)})
    return {
      png: canvas.toDataURL('image/png').split(',')[1],
      rgba: ${size} < 256 ? Array.from(ctx.getImageData(0, 0, ${size}, ${size}).data) : null
    }
  })()`)
  return { size, png: Buffer.from(png, 'base64'), rgba }
}

/** 32-bit BMP as an .ico holds it: rows bottom up, BGRA, then an unused 1-bit mask. */
function bitmap({ size, rgba }) {
  const header = Buffer.alloc(40)
  header.writeUInt32LE(40, 0)
  header.writeInt32LE(size, 4)
  header.writeInt32LE(size * 2, 8)
  header.writeUInt16LE(1, 12)
  header.writeUInt16LE(32, 14)
  const pixels = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const from = (y * size + x) * 4
      const to = ((size - 1 - y) * size + x) * 4
      pixels.set([rgba[from + 2], rgba[from + 1], rgba[from], rgba[from + 3]], to)
    }
  }
  return Buffer.concat([header, pixels, Buffer.alloc(Math.ceil(size / 32) * 4 * size)])
}

async function ico(sizes) {
  const images = []
  for (const size of sizes) images.push(await render(size))
  // Some Windows tools read only 256 px entries as PNG, so the smaller ones are bitmaps.
  const bodies = images.map(image => image.rgba ? bitmap(image) : image.png)
  const directory = Buffer.alloc(6 + 16 * images.length)
  directory.writeUInt16LE(1, 2)
  directory.writeUInt16LE(images.length, 4)
  let offset = directory.length
  images.forEach(({ size }, i) => {
    const entry = 6 + 16 * i
    directory.writeUInt8(size % 256, entry)
    directory.writeUInt8(size % 256, entry + 1)
    directory.writeUInt16LE(1, entry + 4)
    directory.writeUInt16LE(32, entry + 6)
    directory.writeUInt32LE(bodies[i].length, entry + 8)
    directory.writeUInt32LE(offset, entry + 12)
    offset += bodies[i].length
  })
  return Buffer.concat([directory, ...bodies])
}

async function main() {
  page = new BrowserWindow({ show: false })
  await page.loadURL('about:blank')

  const png = async (size, options) => (await render(size, options)).png
  const files = [
    [path.join(__dirname, 'icon.ico'), await ico([16, 20, 24, 32, 40, 48, 64, 128, 256])],
    // macOS leaves a margin around the artwork; electron-builder turns this into the .icns.
    [path.join(__dirname, 'icon.png'), await png(1024, { scale: 0.84 })],
    // A tab shows the favicon at 16 px, so its SVG is the small drawing.
    [path.join(PUBLIC, 'favicon.svg'), SMALL_MARK],
    [path.join(PUBLIC, 'favicon.ico'), await ico([16, 32, 48])],
    // iOS and maskable icons are cut to the system's own shape, so they need a filled square.
    [path.join(PUBLIC, 'apple-touch-icon.png'), await png(180, { scale: 0.7, background: TILE })],
    [path.join(PUBLIC, 'icon-maskable-512.png'), await png(512, { scale: 0.6, background: TILE })],
    [path.join(PUBLIC, 'icon-192.png'), await png(192)],
    [path.join(PUBLIC, 'icon-512.png'), await png(512)]
  ]
  for (const [file, content] of files) {
    fs.writeFileSync(file, content)
    console.log(`${path.relative(process.cwd(), file)}  ${fs.statSync(file).size} bytes`)
  }
}

app.whenReady().then(main).then(() => app.quit(), err => {
  console.error(err)
  app.exit(1)
})
