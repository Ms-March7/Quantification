import { http } from '@kit.NetworkKit'
import { resourceManager } from '@kit.LocalizationKit'

export const SITE: string = 'https://guanlan.local/'

function marketUrl(path: string): string {
  const p = path.split('/')
  if (p.length !== 3 || p[0] !== 'feed' || p[2].length > 150) return ''
  const q = p[2]
  if (p[1] === 'quotes' && /^(?:sh|sz)[0-9]{6}(?:,(?:sh|sz)[0-9]{6}){0,15}$/.test(q)) {
    return 'https://qt.gtimg.cn/q=' + q
  }
  if (p[1] === 'line' && /^(?:sh|sz)[0-9]{6}$/.test(q)) {
    return 'https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=' + q
  }
  if (p[1] === 'minute' && /^(?:sh|sz)[0-9]{6},m(?:1|5|15|30|60)$/.test(q)) {
    return 'https://ifzq.gtimg.cn/appstock/app/kline/mkline?param=' + q + ',,360'
  }
  if (p[1] === 'daily' && /^[01356][0-9]{5},[0-9]{8},[0-9]{8}$/.test(q)) {
    const a = q.split(',')
    return 'https://q.stock.sohu.com/hisHq?code=cn_' + a[0] + '&start=' + a[1] +
      '&end=' + a[2] + '&stat=0&order=A&period=d&rt=json'
  }
  return ''
}

function mime(path: string): string {
  if (path === 'index.html') return 'text/html'
  if (path === 'mark.svg') return 'image/svg+xml'
  if (/^(?:[a-z]+|mobile\/core\/mobile)\.css$/.test(path)) return 'text/css'
  if (/^(?:web|mobile\/core)\/[a-z]+\.js$/.test(path)) return 'text/javascript'
  if (/^pack\/[a-z0-9]+\.json$/.test(path)) return 'application/json'
  if (/^pack\/bars[0-9]+\.dat$/.test(path)) return 'application/octet-stream'
  return ''
}

async function download(url: string): Promise<ArrayBuffer> {
  const request = http.createHttp()
  try {
    const result = await request.request(url, {
      method: http.RequestMethod.GET, expectDataType: http.HttpDataType.ARRAY_BUFFER,
      usingCache: false, connectTimeout: 4000, readTimeout: 5500, maxLimit: 2000000, maxRedirects: 0
    })
    if (result.responseCode !== 200 || !(result.result instanceof ArrayBuffer)) {
      throw new Error('行情源暂不可用')
    }
    return result.result
  } finally {
    request.destroy()
  }
}

function finish(response: WebResourceResponse, type: string, data: ArrayBuffer, code: number): void {
  response.setResponseCode(code)
  response.setReasonMessage(code === 200 ? 'OK' : 'Unavailable')
  response.setResponseMimeType(type)
  response.setResponseEncoding('utf-8')
  response.setResponseHeader([{ headerKey: 'Cache-Control', headerValue: 'no-store' }])
  response.setResponseData(data)
  response.setResponseIsReady(true)
}

async function resolve(response: WebResourceResponse, resources: resourceManager.ResourceManager,
  path: string, main: boolean): Promise<void> {
  try {
    const type = mime(path)
    if (type.length > 0) {
      const data = await resources.getRawFileContent('site/' + path)
      finish(response, type, data.buffer as ArrayBuffer, 200)
      return
    }
    const url = main ? '' : marketUrl(path)
    if (url.length > 0) {
      const content = await download(url)
      finish(response, 'application/octet-stream', content, 200)
      return
    }
    finish(response, 'text/plain', new ArrayBuffer(0), 404)
  } catch {
    finish(response, 'text/plain', new ArrayBuffer(0), 503)
  }
}

export function intercept(request: WebResourceRequest, resources: resourceManager.ResourceManager): WebResourceResponse {
  const response = new WebResourceResponse()
  response.setResponseIsReady(false)
  const url = request.getRequestUrl()
  const path = url.startsWith(SITE) && request.getRequestMethod() === 'GET' ?
    url.substring(SITE.length).split('#')[0] : ''
  resolve(response, resources, path, request.isMainFrame())
  return response
}
