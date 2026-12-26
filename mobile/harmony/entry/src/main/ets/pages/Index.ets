import { common } from '@kit.AbilityKit'
import { webview } from '@kit.ArkWeb'
import { SITE, intercept } from '../Feeds'
import { NativeHost, chooseFile } from '../NativeHost'
import { Board, WatchPage } from './WatchPage'

@Entry
@Component
struct Index {
  @State private page: string = 'live'
  @State private dark: boolean = false
  @State private blocked: boolean = false
  @State private manage: boolean = false
  @State private board: Board = new Board()
  private keys: string[] = ['live', 'pool', 'strategies', 'test']
  private labels: string[] = ['行情', '预选池', '策略库', '回测']
  private icons: Resource[] = [$r('app.media.pulse'), $r('app.media.filter'),
    $r('app.media.layers'), $r('app.media.chart')]
  private controller: webview.WebviewController = new webview.WebviewController()
  private context: common.UIAbilityContext = this.getUIContext().getHostContext() as common.UIAbilityContext
  private host: NativeHost = new NativeHost(this.context,
    (tab: string, dark: boolean, blocked: boolean) => {
      this.page = tab
      this.dark = dark
      this.blocked = blocked
      if (tab !== 'live') this.manage = false
    },
    (text: string) => {
      try {
        const view = JSON.parse(text) as Board
        if (!view.visible) this.manage = false
        this.board = view
      } catch {
        this.board = new Board()
      }
    })

  private ink(active: boolean): string {
    if (active) return this.dark ? '#95A3FF' : '#465BE3'
    return this.dark ? '#BEC9DC' : '#54617A'
  }

  private action(command: string, value: string): void {
    if (command === 'manage') {
      this.manage = true
      return
    }
    this.controller.runJavaScript('window.glWatch?.(' + JSON.stringify(command) + ',' +
      JSON.stringify(value) + ')').catch(() => {})
  }

  private select(key: string): void {
    this.manage = false
    this.controller.runJavaScript('window.glNavigate?.(' + JSON.stringify(key) + ')').catch(() => {})
  }

  onBackPress(): boolean {
    if (this.manage && !this.blocked) {
      this.manage = false
      return true
    }
    this.controller.runJavaScript('window.glBack?.() === true').then((handled: string) => {
      if (handled !== 'true') this.context.moveAbilityToBackground()
    }).catch(() => { this.context.moveAbilityToBackground() })
    return true
  }

  onPageHide(): void {
    try { this.controller.onInactive() } catch {}
  }

  onPageShow(): void {
    try { this.controller.onActive() } catch {}
  }

  build() {
    Column() {
      if (this.page === 'live' && this.manage && !this.blocked) {
        Row() {
          Text('‹  返回行情').height(40).fontSize(15).fontColor(this.ink(true))
            .onClick(() => { this.manage = false })
        }.width('100%').padding({ left: 16 })
      }
      Stack() {
        Web({ src: SITE + 'index.html#live', controller: this.controller })
          .javaScriptAccess(true).domStorageAccess(true).fileAccess(false)
          .mixedMode(MixedMode.None).cacheMode(CacheMode.None)
          .javaScriptProxy({ object: this.host, name: 'GuanlanHost',
            methodList: ['state', 'watch', 'save', 'openLink'], controller: this.controller })
          .onInterceptRequest((e: OnInterceptRequestEvent) => {
            return intercept(e.request, this.context.resourceManager)
          })
          .onOverrideUrlLoading((req: WebResourceRequest) => {
            const url = req.getRequestUrl()
            return url !== SITE + 'index.html' && !url.startsWith(SITE + 'index.html#')
          })
          .onShowFileSelector((event: OnShowFileSelectorEvent) => {
            chooseFile(this.context, event.result)
            return true
          })
          .width('100%').height('100%')
        if (this.page === 'live' && this.board.visible && !this.manage && !this.blocked) {
          WatchPage({ data: this.board, dark: this.dark,
            action: (key: string, value: string) => this.action(key, value) })
        }
      }.layoutWeight(1).width('100%')
      if (!this.blocked) {
        Divider().color(this.dark ? '#2B364B' : '#E3E8F1').strokeWidth(0.5)
        Row() {
          ForEach(this.keys, (key: string, i: number) => {
            Column({ space: 4 }) {
              Image(this.icons[i]).width(23).height(23).fillColor(this.ink(this.page === key))
              Text(this.labels[i]).fontColor(this.ink(this.page === key)).fontSize(12)
                .fontWeight(this.page === key ? FontWeight.Medium : FontWeight.Normal)
            }.layoutWeight(1).height(59).justifyContent(FlexAlign.Center)
              .accessibilityGroup(true).accessibilityText(this.labels[i])
              .onClick(() => this.select(key))
          }, (key: string) => key)
        }.width('100%').backgroundColor(this.dark ? '#171D2A' : '#FFFFFF')
      }
    }.height('100%').width('100%').backgroundColor(this.dark ? '#0E121B' : '#F3F5F9')
  }
}
