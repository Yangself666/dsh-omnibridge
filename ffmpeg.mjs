import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { createReadStream, createWriteStream } from 'node:fs'
import { chmod, rename, lstat, mkdir, stat, unlink, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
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
function verify(size, checksum, progress) {
  const hash = createHash('sha256')
  let bytes = 0
  return new Transform({
    transform(chunk, _, done) {
      if (chunk.length) progress?.()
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

const localLabel = '选择本地 FFmpeg'
const config = root => path.join(root,'local.json')
const pickerScript = [
  "$ErrorActionPreference='Stop'",
  "Add-Type -AssemblyName System.Windows.Forms",
  "$d=New-Object System.Windows.Forms.OpenFileDialog",
  "$d.Title='选择可信的 FFmpeg 程序，确认后将运行检测'",
  "$d.Filter='FFmpeg (ffmpeg.exe)|ffmpeg.exe|EXE (*.exe)|*.exe'",
  "try { if ($d.ShowDialog() -eq 'OK') { [Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($d.FileName))) } } finally { $d.Dispose() }"
].join('\n')

async function openPicker(signal) {
  const opts={signal,windowsHide:true}
  try {
    if (process.platform==='win32') {
      const ps=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
      const {stdout}=await execute(ps,['-NoProfile','-STA','-EncodedCommand',Buffer.from(pickerScript,'utf16le').toString('base64')],opts)
      return Buffer.from(stdout.trim(),'base64').toString('utf8')
    }
    const mac=process.platform==='darwin'
    const {stdout}=await execute(mac?'/usr/bin/osascript':'/usr/bin/zenity',
      mac?['-e','POSIX path of (choose file with prompt "选择可信的 FFmpeg 程序")']:['--file-selection','--title=选择可信的 FFmpeg 程序'],opts)
    return stdout.trimEnd()
  } catch(e) {
    signal?.throwIfAborted()
    if ((process.platform==='linux' && e.code===1) || e.stderr?.includes('(-128)')) return ''
    throw Error('无法打开文件选择器。'+hint)
  }
}

export async function selectFFmpeg({signal,root=privateRoot,pick=openPicker}={}) {
  const file=await pick(signal)
  if (!file) return null
  const info=await findFFmpeg({signal,root,candidates:[file],includeCache:false})
  if (!info) throw Error('所选程序不可用或缺少 libx264、AAC 编码器。原设置已保留。')
  await mkdir(root,{recursive:true,mode:0o700})
  const temp=path.join(root,randomUUID()+'.tmp')
  try {
    await writeFile(temp,JSON.stringify({file}),{flag:'wx',mode:0o600,signal})
    signal?.throwIfAborted()
    await rename(temp,config(root))
  } finally { await unlink(temp).catch(()=>{}) }
  return {...info,source:'已保存本地路径'}
}

export async function findFFmpeg({signal, root=privateRoot, candidates,includeCache=true}={}) {
  const cache = managed(root)
  const dirs = (process.env.PATH||'').split(path.delimiter).map(d=>d.replace(/^"|"$/g,''))
    .filter(d=>path.isAbsolute(d) && path.resolve(d)!==process.cwd() && !d.startsWith('\\\\'))
  let saved
  if (!candidates) {
    try { saved=JSON.parse(await readFile(config(root),'utf8')).file } catch {}
  }
  const files = candidates ?? [saved,process.env.OMNIBRIDGE_FFMPEG, beside, ...dirs.map(d=>path.join(d,name))]
  for (const file of new Set(includeCache?[...files,cache]:files)) {
    signal?.throwIfAborted()
    if (typeof file!=='string' || !path.isAbsolute(file)) continue
    try {
      if (!(await stat(file)).isFile()) continue
      const version = file===cache ? await checkedCache(file,signal) : await probe(file,signal)
      if (version) return {file,version,source:file===cache?'插件缓存':file===saved?'已保存本地路径':'本机'}
    } catch { signal?.throwIfAborted() }
  }
}

async function download(url,wheel,signal,{connect=5000,idle=10000,total=300000}={}) {
  const stop=new AbortController()
  const abort=signal?AbortSignal.any([signal,stop.signal]):stop.signal
  const timeout=message=>stop.abort(Error(message+' 可改用“选择本地 FFmpeg”。'))
  const limit=setTimeout(timeout,total,'下载超过 5 分钟。')
  let timer=setTimeout(timeout,connect,'5 秒内未收到下载服务器响应。')
  try {
    const res=await fetch(url,{redirect:'error',signal:abort,credentials:'omit'})
    clearTimeout(timer)
    if (!res.ok || !res.body) {
      stop.abort()
      throw Error('PyPI HTTP '+res.status)
    }
    timer=setTimeout(timeout,idle,'下载连续 10 秒无数据。')
    await pipeline(Readable.fromWeb(res.body,{signal:abort}),verify(pin.bytes,pin.sha256,()=>timer.refresh()),
      createWriteStream(wheel,{flags:'wx',mode:0o600}),{signal:abort})
  } catch(e) {
    signal?.throwIfAborted()
    if (stop.signal.aborted && stop.signal.reason.name==='Error') throw stop.signal.reason
    if (e.name==='TypeError') throw Error('网络无法访问下载源，可改用“选择本地 FFmpeg”。')
    throw e
  } finally {
    clearTimeout(timer)
    clearTimeout(limit)
  }
}

async function install(root, signal, deadlines) {
  const dest = managed(root)
  const dir = path.dirname(dest)
  await mkdir(dir, {recursive:true,mode:0o700})
  const id = randomUUID()
  const wheel = path.join(dir,id+'.whl')
  const staged = path.join(dir,id+'-'+name)
  try {
    const url = new URL(pin.url)
    if (url.origin !== 'https://files.pythonhosted.org') throw Error('下载源不受支持。')
    await download(url,wheel,signal,deadlines)
    await pipeline(createReadStream(wheel,{start:pin.start,end:pin.start+pin.length-1}),
      createInflateRaw(),verify(pin.unpacked,pin.binarySha256),
      createWriteStream(staged,{flags:'wx',mode:0o600}),{signal})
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
    const detail = /校验|SHA-256|预期大小|PyPI HTTP|编码器|选择本地 FFmpeg/.test(e.message) ? e.message : '请检查网络、磁盘空间和执行权限。'
    throw Error('FFmpeg 安装失败。'+detail+' '+hint)
  } finally {
    await Promise.all([wheel,staged].map(p=>unlink(p).catch(()=>{})))
  }
}

export async function ensureFFmpeg({signal,choose,root=privateRoot,candidates,pick,deadlines}={}) {
  const found = await findFFmpeg({signal,root,candidates})
  if (found) return found
  const title = !pin?'当前平台没有自动安装包，请选择可信的本地程序。': '未找到可用的 FFmpeg。可选择可信的本地程序，或从 PyPI 下载 imageio-ffmpeg 0.8.2（'+platform+'，约 '+
    Math.ceil(pin.bytes/1048576)+' MiB），校验并安装到当前用户的 OmniBridge 缓存？不改系统 PATH，不上传视频。'
  const action=await choose(title,pin?[localLabel,'安装 FFmpeg']:[localLabel])
  if (action===localLabel) return selectFFmpeg({signal,root,pick})
  if (!pin || action!=='安装 FFmpeg') return null
  signal?.throwIfAborted()
  if (!installing) installing = install(root,signal,deadlines).finally(()=>{installing=undefined})
  const result = await installing
  signal?.throwIfAborted()
  return result
}
