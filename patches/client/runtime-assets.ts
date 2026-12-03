import JSZip from 'jszip'

// Mojang's immutable 26.2 client artifact. Retrieved only by the authenticated
// player's browser. The build never copies Minecraft textures, models or fonts.
export const OFFICIAL_CLIENT = Object.freeze({
  url: 'https://piston-data.mojang.com/v1/objects/2dc72797acbc1b63fc16a11c4ac393605f453754/client.jar',
  sha1: '2dc72797acbc1b63fc16a11c4ac393605f453754',
  bytes: 39193383,
})

const data: Record<string, unknown> = Object.create(null)
const images: Record<string, string> = Object.create(null)
const urls: string[] = []
const EMPTY_PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg=='

export function runtimeAsset(name: string) {
  return images[name] ?? EMPTY_PIXEL
}

export async function prepareOfficialAssets(progress: (downloaded: number, total: number) => void, signal: AbortSignal) {
  const response = await fetch(OFFICIAL_CLIENT.url, { signal, credentials: 'omit', redirect: 'error' })
  if (!response.ok || !response.body) throw new Error('OFFICIAL_ASSET_DOWNLOAD')
  const chunks: Uint8Array[] = []
  const reader = response.body.getReader()
  let downloaded = 0
  while (true) {
    const result = await reader.read()
    if (result.done) break
    downloaded += result.value.byteLength
    if (downloaded > OFFICIAL_CLIENT.bytes) { await reader.cancel(); throw new Error('OFFICIAL_ASSET_LENGTH') }
    chunks.push(result.value)
    progress(downloaded, OFFICIAL_CLIENT.bytes)
  }
  if (downloaded !== OFFICIAL_CLIENT.bytes) throw new Error('OFFICIAL_ASSET_LENGTH')
  const bytes = new Uint8Array(downloaded)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', bytes))
  if (Array.from(digest, value => value.toString(16).padStart(2, '0')).join('') !== OFFICIAL_CLIENT.sha1) throw new Error('OFFICIAL_ASSET_DIGEST')
  signal.throwIfAborted()
  const zip = await JSZip.loadAsync(bytes, { createFolders: false })
  const blockstates: Record<string, unknown> = Object.create(null)
  const models: Record<string, unknown> = Object.create(null)
  const definitions: Record<string, unknown> = Object.create(null)
  const textures = { block: [] as Array<[string, ImageBitmap]>, item: [] as Array<[string, ImageBitmap]> }
  let expanded = 0
  for (const [path, entry] of Object.entries(zip.files)) {
    signal.throwIfAborted()
    if (entry.dir || !path.startsWith('assets/minecraft/')) continue
    const relative = path.slice('assets/minecraft/'.length)
    if (!/^(?:textures\/.+\.png|(?:blockstates|models|items)\/.+\.json|lang\/en_us\.json)$/.test(relative)) continue
    const contents = await entry.async('uint8array')
    expanded += contents.length
    if (contents.length > 8 * 1024 * 1024 || expanded > 180 * 1024 * 1024) throw new Error('OFFICIAL_ASSET_BOUNDS')
    if (relative.endsWith('.png')) {
      const blob = new Blob([contents as Uint8Array<ArrayBuffer>], { type: 'image/png' })
      const url = URL.createObjectURL(blob)
      urls.push(url)
      images[relative.slice('textures/'.length)] = url
      const match = /^textures\/(block|item)\/(.+)\.png$/.exec(relative)
      if (match) {
        const bitmap = await createImageBitmap(blob)
        if (bitmap.width > 2048 || bitmap.height > 32768) { bitmap.close(); throw new Error('OFFICIAL_TEXTURE_BOUNDS') }
        textures[match[1] as 'block' | 'item'].push([match[2], bitmap])
      }
    } else {
      const value: unknown = JSON.parse(new TextDecoder().decode(contents))
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('OFFICIAL_ASSET_JSON_SCHEMA')
      const parsed = value as Record<string, unknown> & { textures?: Record<string, unknown>, ugnForceTranslucentTextures?: Record<string, true> }
      if (relative.startsWith('blockstates/')) blockstates[relative.slice(12, -5)] = parsed
      else if (relative.startsWith('models/')) {
        // The MIT atlas consumer keys textures without Minecraft's namespace;
        // model identifiers and modern item-selector types keep theirs.
        for (const key of Object.keys(parsed.textures ?? {})) {
          const reference = parsed.textures[key]
          if (typeof reference === 'string') parsed.textures[key] = reference.replace(/^minecraft:/, '')
          else if (reference && typeof reference === 'object' && 'sprite' in reference && typeof reference.sprite === 'string') {
            // Native26.2 permits sprite objects. Keep the rendering hint rather
            // than silently discarding it when adapting the parser's string API.
            if ('force_translucent' in reference && reference.force_translucent === true) (parsed.ugnForceTranslucentTextures ??= {})[key] = true
            parsed.textures[key] = reference.sprite.replace(/^minecraft:/, '')
          } else throw new Error('OFFICIAL_MODEL_TEXTURE_SCHEMA')
        }
        models[relative.slice(7, -5)] = parsed
      }
      else if (relative.startsWith('items/')) definitions[relative.slice(6, -5)] = parsed
      else data.language = parsed
    }
  }
  for (const kind of ['block', 'item'] as const) {
    // The first frame supplies static rendering; animated textures are reported
    // separately as an unsupported presentation feature until runtime animation
    // metadata is implemented. No unrelated atlas or version is substituted.
    const size = 16
    const columns = Math.ceil(Math.sqrt(textures[kind].length))
    const rows = Math.ceil(textures[kind].length / columns)
    const canvas = document.createElement('canvas')
    canvas.width = columns * size; canvas.height = rows * size
    const context = canvas.getContext('2d')!
    context.imageSmoothingEnabled = false
    const coordinates: Record<string, unknown> = Object.create(null)
    for (const [index, [name, bitmap]] of textures[kind].entries()) {
      const x = index % columns, y = Math.floor(index / columns)
      context.drawImage(bitmap, 0, 0, bitmap.width, bitmap.width, x * size, y * size, size, size)
      bitmap.close()
      coordinates[name] = { u: x / columns, v: y / rows, su: 1 / columns, sv: 1 / rows, tileIndex: index }
    }
    const atlasName = kind === 'block' ? 'blocks' : 'items'
    data[`${atlasName}Atlases.json`] = { latest: { textures: coordinates, width: canvas.width, height: canvas.height, tileSize: size, suSv: 1 / columns } }
    images[`${atlasName}AtlasLatest.png`] = canvas.toDataURL('image/png')
    // No legacy image is supplied: this runtime supports precisely native 26.2.
    images[`${atlasName}AtlasLegacy.png`] = ''
  }
  data['blockStatesModels.json'] = { blockstates: { latest: blockstates }, models: { latest: models } }
  data['itemDefinitions.json'] = { latest: definitions }
  data['blockAnimations.json'] = {}
  const globals = globalThis as typeof globalThis & { __UGN_ASSET_DATA__?: typeof data, __UGN_ASSET_URL__?: typeof runtimeAsset }
  globals.__UGN_ASSET_DATA__ = data
  globals.__UGN_ASSET_URL__ = runtimeAsset
  return { blockstates: Object.keys(blockstates).length, models: Object.keys(models).length }
}

export function disposeOfficialAssets() {
  for (const url of urls.splice(0)) URL.revokeObjectURL(url)
  for (const key of Object.keys(images)) delete images[key]
  for (const key of Object.keys(data)) delete data[key]
}
