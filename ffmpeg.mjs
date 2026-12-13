import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { createReadStream, createWriteStream } from 'node:fs'
import { chmod, rename, lstat, mkdir, stat, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { createInflateRaw } from 'node:zlib'
import { builds } from './ffmpeg-builds.mjs'

const execute = promisify(execFile)
const name = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
const platform = process.platform + '-' + process.arch
const pin = builds[platform]
const beside = fileURLToPath(new URL('./' + name, import.meta.url))
const privateRoot = path.join(homedir(), '.cache', 'dsh-omnibridge', 'ffmpeg')
const hint = '可手动安装带 libx264 和 AAC 的 FFmpeg，并把 OMNIBRIDGE_FFMPEG 设为程序绝对路径。'
let installing

// Both the downloaded wheel and the fixed DEFLATE payload must match the manifest.
// No archive paths, Python modules, setup scripts or shell commands are executed.
function verify(size, checksum) {
  const hash = createHash('sha256')
  let bytes = 0
  return new Transform({
    transform(chunk, _, done) {
      bytes += chunk.length
      if (bytes > size) return done(Error('文件超过预期大小。'))
      hash.update(chunk)
      done(null, chunk)
    },
    flush(done) {
      done(bytes === size && hash.digest('hex') === checksum ? null : Error('SHA-256 或大小不匹配。'))
    }
  })
}

async function probe(file, signal) {
  const opts = { windowsHide:true, timeout:10000, signal, maxBuffer:1024*1024 }
  const version = (await execute(file, ['-version'], opts)).stdout.match(/^ffmpeg version ([^\s]+)/i)?.[1]
  if (!version) return
  const list = (await execute(file, ['-hide_banner','-encoders'], opts)).stdout
  if (/\slibx264\s/.test(list) && /\saac\s/.test(list)) return version.slice(0,80)
}

function managed(root) {
  return pin && path.join(root, platform, pin.binarySha256, name)
}
async function checkedCache(file, signal) {
  const info = await lstat(file)
  if (!info.isFile() || info.size !== pin.unpacked) return
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file,{signal})) hash.update(chunk)
  if (hash.digest('hex') !== pin.binarySha256) return
  return probe(file,signal)
}

export async function findFFmpeg({signal, root=privateRoot, candidates}={}) {
  const cache = managed(root)
  const dirs = (process.env.PATH||'').split(path.delimiter).map(d=>d.replace(/^"|"$/g,''))
    .filter(d=>path.isAbsolute(d) && path.resolve(d)!==process.cwd() && !d.startsWith('\\\\'))
  const files = candidates ?? [process.env.OMNIBRIDGE_FFMPEG, beside, ...dirs.map(d=>path.join(d,name))]
  for (const file of new Set([...files,cache])) {
    signal?.throwIfAborted()
    if (!file || !path.isAbsolute(file)) continue
    try {
      if (!(await stat(file)).isFile()) continue
      const version = file===cache ? await checkedCache(file,signal) : await probe(file,signal)
      if (version) return {file,version,source:file===cache?'插件缓存':'本机'}
    } catch { signal?.throwIfAborted() }
  }
}

async function install(root, signal) {
  const dest = managed(root)
  const dir = path.dirname(dest)
  await mkdir(dir, {recursive:true,mode:0o700})
  const id = randomUUID()
  const wheel = path.join(dir,id+'.whl')
  const staged = path.join(dir,id+'-'+name)
  try {
    const url = new URL(pin.url)
    if (url.origin !== 'https://files.pythonhosted.org') throw Error('下载源不受支持。')
    const timeout = AbortSignal.timeout(300000)
    const abort = signal ? AbortSignal.any([signal,timeout]) : timeout
    const res = await fetch(url,{redirect:'error',signal:abort,credentials:'omit'})
    if (!res.ok || !res.body) throw Error('PyPI HTTP '+res.status)
    await pipeline(res.body,verify(pin.bytes,pin.sha256),
      createWriteStream(wheel,{flags:'wx',mode:0o600}),{signal:abort})
    await pipeline(createReadStream(wheel,{start:pin.start,end:pin.start+pin.length-1}),
      createInflateRaw(),verify(pin.unpacked,pin.binarySha256),
      createWriteStream(staged,{flags:'wx',mode:0o600}),{signal:abort})
    await chmod(staged,0o700)
    if (!await probe(staged,signal)) throw Error('下载版本缺少必要编码器。')
    signal?.throwIfAborted()
    // Publish only a verified binary, replacing any damaged copy in this private cache.
    try { await rename(staged,dest) } catch (e) {
      if (!await checkedCache(dest,signal).catch(()=>false)) throw e
    }
    const version = await checkedCache(dest,signal)
    if (!version) throw Error('缓存校验失败，请移除损坏的插件缓存后重试。')
    return {file:dest,version,source:'插件缓存'}
  } catch (e) {
    signal?.throwIfAborted()
    const detail = /校验|SHA-256|预期大小|PyPI HTTP|编码器/.test(e.message) ? e.message : '请检查网络、磁盘空间和执行权限。'
    throw Error('FFmpeg 安装失败。'+detail+' '+hint)
  } finally {
    await Promise.all([wheel,staged].map(p=>unlink(p).catch(()=>{})))
  }
}

export async function ensureFFmpeg({signal,choose,root=privateRoot,candidates}={}) {
  const found = await findFFmpeg({signal,root,candidates})
  if (found) return found
  if (!pin) throw Error('未找到 FFmpeg，当前平台没有自动安装包。'+hint)
  const title = '未找到可用的 FFmpeg。是否从 PyPI 下载 imageio-ffmpeg 0.8.2（'+platform+'，约 '+
    Math.ceil(pin.bytes/1048576)+' MiB），校验并安装到当前用户的 OmniBridge 缓存？不改系统 PATH，不上传视频。'
  if (await choose(title,['安装 FFmpeg']) !== '安装 FFmpeg') return null
  signal?.throwIfAborted()
  if (!installing) installing = install(root,signal).finally(()=>{installing=undefined})
  const result = await installing
  signal?.throwIfAborted()
  return result
}
