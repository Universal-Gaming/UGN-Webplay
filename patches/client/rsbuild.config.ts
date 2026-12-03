import { defineConfig, mergeRsbuildConfig } from '@rsbuild/core'
import { appAndRendererSharedConfig } from '../rsbuildSharedConfig'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

const virtualDirectory = path.resolve('generated/ugn-asset-modules')
const workspace = path.resolve('../../../..')
fs.mkdirSync(virtualDirectory, { recursive: true })
const emptyAtlas = { latest: { textures: {}, width: 16, height: 16, tileSize: 16, suSv: 1 } }
const config = { version: 1, defaultProxy: '', defaultProxies: [], promoteServers: [], pauseLinks: [], allowAutoConnect: false, showModsButton: false, mapsProvider: '', skinTexturesProxy: '', watermark: 'UGN • Native 26.2', defaultSettings: { renderDistance: 4, volume: 0, menuBackground: 'none', activeRenderer: 'threejs', autoJump: 'never', autoParkour: false, customChannels: false, modsSupport: false, voiceChatEnabled: false }, forceSettings: { volume: true, activeRenderer: true, autoJump: true, autoParkour: true, customChannels: true, modsSupport: true, voiceChatEnabled: true } }

export default mergeRsbuildConfig(appAndRendererSharedConfig(), defineConfig({
  html: { template: './ugn/index.html', title: 'UGN Minecraft 26.2' },
  source: {
    entry: { index: './ugn/bootstrap.ts' },
    alias: {
      sharp: false,
      // Offline datapack extraction is not a UGN launch path. Server packs use
      // the bounded isolated fflate validator, not this Node archive dependency.
      'adm-zip': false,
      'ugn-resource-packs': path.join(workspace, 'packages/resource-packs/index.ts'),
      'ugn-resource-pack-worker': path.resolve('ugn/resource-pack-worker.ts'),
      'ugn-resource-pack-cache': path.join(workspace, 'packages/resource-packs/indexeddb-cache.ts'),
      fflate: path.join(workspace, 'node_modules/fflate'),
    },
    define: {
      'process.env.INLINED_APP_CONFIG': JSON.stringify(config),
      'process.env.DISABLE_SERVICE_WORKER': 'true',
      'process.env.ENABLE_COOKIE_STORAGE': 'false',
      'process.env.WS_PORT': 'false',
      'process.env.MIN_MC_VERSION': '"26.2"',
      'process.env.MAX_MC_VERSION': '"26.2"',
      'process.env.MINECRAFT_RENDERER_VERSION': '"0.1.156"',
      'process.env.GITHUB_URL': '"https://github.com/Universal-Gaming/UGN-Webplay"',
    },
  },
  output: { distPath: { root: 'ugn-dist' }, sourceMap: false, cleanDistPath: true, minify: false },
  performance: { chunkSplit: { strategy: 'split-by-module' } },
  tools: {
    rspack(config, { appendPlugins, rspack }) {
      appendPlugins({ apply(compiler) {
        compiler.hooks.done.tap('ugn-bundled-dependency-inventory', stats => {
          const packages = new Map<string, { name: string, version: string, license: unknown, directory: string, files: string[] }>()
          for (const module of stats.compilation.modules) {
            const resource = module.resource?.split('?')[0]
            if (!resource || !path.isAbsolute(resource)) continue
            let directory = path.dirname(resource)
            while (true) {
              const manifest = path.join(directory, 'package.json')
              if (fs.existsSync(manifest)) {
                const metadata = JSON.parse(fs.readFileSync(manifest, 'utf8'))
                if (metadata.name && metadata.version) {
                  const key = `${metadata.name}@${metadata.version}`
                  let dependency = packages.get(key)
                  if (!dependency) { dependency = { name: metadata.name, version: metadata.version, license: metadata.license ?? metadata.licenses, directory, files: [] }; packages.set(key, dependency) }
                  if (!dependency.files.includes(resource)) dependency.files.push(resource)
                }
                break
              }
              const parent = path.dirname(directory)
              if (parent === directory) break
              directory = parent
            }
          }
          fs.writeFileSync(path.resolve('generated/ugn-bundled-dependencies.json'), JSON.stringify([...packages.values()], null, 2))
        })
      } })
      appendPlugins(new rspack.NormalModuleReplacementPlugin(/mc-assets|\.(png|jpe?g|mp3|ttf)$/, resource => {
        const requested = resource.request.replaceAll('\\', '/')
        const source = path.resolve(resource.context, resource.request).replaceAll('\\', '/')
        const marker = requested.includes('mc-assets/dist/') ? requested.split('mc-assets/dist/')[1] : source.includes('/mc-assets/dist/') ? source.split('/mc-assets/dist/')[1] : undefined
        let contents: string | undefined
        if (marker?.endsWith('.json')) {
          const fallback = marker.includes('Atlases') ? emptyAtlas : marker === 'blockStatesModels.json' ? { blockstates: { latest: {} }, models: { latest: {} } } : marker === 'itemDefinitions.json' ? { latest: {} } : {}
          contents = `module.exports = globalThis.__UGN_ASSET_DATA__?.[${JSON.stringify(marker)}] ?? ${JSON.stringify(fallback)};`
        } else if (marker?.endsWith('.png')) {
          const texture = marker.replace(/^other-textures\/[^/]+\//, '')
          contents = `module.exports = globalThis.__UGN_ASSET_URL__?.(${JSON.stringify(texture)}) ?? '';`
        } else if (marker?.startsWith('textureReplacements/')) {
          contents = 'module.exports = {};'
        } else if (/\.(?:png|jpe?g|mp3|ttf)$/.test(source) && !source.includes('/pixelarticons/')) {
          // Source screenshots, legacy Minecraft UI files and sound recordings
          // are omitted. Only the player's verified official artifact supplies
          // game assets. Original UI icons remain code/CSS generated.
          contents = "module.exports = '';"
        }
        if (contents === undefined) return
        const file = path.join(virtualDirectory, crypto.createHash('sha256').update(source + requested).digest('hex') + '.cjs')
        fs.writeFileSync(file, contents)
        resource.request = file
      }))
      config.optimization = { ...config.optimization, concatenateModules: false }
    },
  },
}))
