import { common } from '@kit.AbilityKit'
import { picker, fileIo as fs } from '@kit.CoreFileKit'
import { promptAction } from '@kit.ArkUI'

export async function chooseFile(context: common.UIAbilityContext, result: FileSelectorResult): Promise<void> {
  try {
    const options = new picker.DocumentSelectOptions()
    options.maxSelectNumber = 1
    options.fileSuffixFilters = ['.json']
    const selection = await new picker.DocumentViewPicker(context).select(options)
    result.handleFileList(selection.slice(0, 1))
  } catch {
    result.handleFileList([])
  }
}

export class NativeHost {
  private context: common.UIAbilityContext
  private render: (tab: string, dark: boolean, blocked: boolean) => void
  private renderWatch: (data: string) => void
  private busy: boolean = false

  constructor(ctx: common.UIAbilityContext,
    render: (tab: string, dark: boolean, blocked: boolean) => void,
    watch: (data: string) => void) {
    this.context = ctx
    this.render = render
    this.renderWatch = watch
  }

  state(tab: string, dark: boolean, blocked: boolean): void {
    this.render(tab, dark, blocked)
  }

  watch(data: string): void {
    if (data.length <= 32000) this.renderWatch(data)
  }

  openLink(url: string): void {
    if (url.length > 2048 || !/^https:\/\/[a-zA-Z0-9.-]+\//.test(url)) return
    this.context.openLink(url).catch(() => {
      promptAction.showToast({ message: '暂时无法打开此链接' })
    })
  }

  save(name: string, body: string): void {
    if (this.busy || name.length > 96 || /[\\\/\r\n]/.test(name) ||
      !/\.(csv|json)$/.test(name) || body.length > 3145728) return
    this.exportFile(name, body)
  }

  private async exportFile(name: string, body: string): Promise<void> {
    this.busy = true
    try {
      const options = new picker.DocumentSaveOptions()
      options.newFileNames = [name]
      const targets = await new picker.DocumentViewPicker(this.context).save(options)
      if (!targets.length) return
      const file = await fs.open(targets[0], fs.OpenMode.WRITE_ONLY | fs.OpenMode.TRUNC)
      try {
        await fs.write(file.fd, body)
      } finally {
        await fs.close(file)
      }
      promptAction.showToast({ message: '已保存' })
    } catch {
      promptAction.showToast({ message: '未保存文件' })
    } finally {
      this.busy = false
    }
  }
}
