export class QuoteLine {
  code: string = ''
  label: string = ''
  last: string = ''
  percent: string = ''
  sign: number = 0
  date: string = ''
}

export class Board {
  visible: boolean = false
  status: string = ''
  stamp: string = ''
  offline: boolean = false
  attention: boolean = false
  delay: string = '5'
  groups: string[] = []
  group: string = '我的自选'
  header: string = '最新价'
  sort: string = ''
  asc: boolean = false
  quotes: QuoteLine[] = []
  indices: QuoteLine[] = []
}

@Component
export struct WatchPage {
  @Prop data: Board
  @Prop dark: boolean
  action: (command: string, value: string) => void = () => {}
  private rates: string[] = ['3', '5', '10', '30', 'pause']

  private paper(): string { return this.dark ? '#171D2A' : '#FFFFFF' }
  private fg(): string { return this.dark ? '#EDF1FB' : '#172038' }
  private mid(): string { return this.dark ? '#ADBBD0' : '#57657F' }
  private rule(): string { return this.dark ? '#293346' : '#E4EAF2' }
  private primary(): string { return this.dark ? '#92A3FF' : '#465BE3' }
  private price(n: number): string {
    if (n > 0) return this.dark ? '#FF737F' : '#D83E4A'
    if (n < 0) return this.dark ? '#43D3AA' : '#00836B'
    return this.mid()
  }
  private order(name: string, key: string): string {
    return key.length > 0 && this.data.sort === key ? name + (this.data.asc ? ' ↑' : ' ↓') : name
  }

  @Builder
  private ratesMenu() {
    Menu() {
      ForEach(this.rates, (s: string) => {
        MenuItem({ content: (s === 'pause' ? '暂停刷新' : '每 ' + s + ' 秒') +
          (this.data.delay === s ? '  ✓' : '') }).onClick(() => this.action('delay', s))
      })
    }
  }

  @Builder
  private quoteRow(q: QuoteLine) {
    Row() {
      Column({ space: 3 }) {
        Text(q.label).fontSize(16).fontWeight(FontWeight.Medium).fontColor(this.fg()).maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
        Text(q.code + (this.data.offline && q.date.length > 0 && q.date !== this.data.stamp ? ' · ' + q.date : ''))
          .fontSize(11).fontColor(this.mid())
      }.alignItems(HorizontalAlign.Start).layoutWeight(1)
      Text(q.last).fontSize(17).fontWeight(FontWeight.Medium).fontColor(this.price(q.sign))
        .width('31%').textAlign(TextAlign.End).maxLines(1).minFontSize(12).maxFontSize(17)
      Text(q.percent).fontSize(14).fontWeight(FontWeight.Medium).fontColor(this.price(q.sign))
        .width(82).height(33).textAlign(TextAlign.Center).borderRadius(7)
        .backgroundColor('#16' + this.price(q.sign).substring(1)).margin({ left: 10 })
    }
    .height(62).width('100%')
    .onClick(() => this.action('selectTicker', q.code))
  }

  build() {
    Column() {
      Row({ space: 8 }) {
        Image($r('app.media.mark')).width(30).height(30)
        Text('观澜').fontWeight(FontWeight.Bold).fontSize(20).fontColor(this.fg())
        Blank()
        Text(this.dark ? '浅色' : '深色').height(43).fontColor(this.mid()).fontSize(14)
          .padding({ left: 10, right: 10 }).onClick(() => this.action('theme', ''))
        Text('更多').height(43).fontColor(this.primary()).fontSize(14).onClick(() => this.action('more', ''))
      }.width('100%').height(54).padding({ left: 16, right: 16 }).backgroundColor(this.paper())

      Row({ space: 7 }) {
        Text(this.data.status + ' ▾').fontSize(13).height(40).fontWeight(FontWeight.Medium)
          .fontColor(this.data.attention ? (this.dark ? '#E3AE5A' : '#A16316') : this.mid())
          .bindMenu(this.ratesMenu)
        Text(this.data.stamp).fontSize(12).fontColor(this.mid())
        Blank()
        Text('刷新').height(40).fontSize(14).fontColor(this.primary()).onClick(() => this.action('refresh', ''))
      }.width('100%').padding({ left: 16, right: 16 })

      if (this.data.indices.length > 0) {
        Row() {
          ForEach(this.data.indices, (item: QuoteLine) => {
            Column({ space: 3 }) {
              Text(item.label).fontSize(12).maxLines(1).fontColor(this.mid())
              Text(item.last).maxLines(1).minFontSize(11).maxFontSize(16).height(21)
                .fontWeight(FontWeight.Medium).fontColor(this.price(item.sign))
              Text(item.percent).fontSize(12).fontColor(this.price(item.sign))
            }.layoutWeight(1)
          })
        }.width('100%').padding({ left: 8, right: 8, top: 4, bottom: 7 })
      }

      Scroll() {
        Row({ space: 19 }) {
          ForEach(this.data.groups, (group: string) => {
            Column() {
              Text(group).fontColor(group === this.data.group ? this.primary() : this.mid())
                .fontSize(15).height(39).fontWeight(group === this.data.group ? FontWeight.Bold : FontWeight.Normal)
              Row().width(19).height(3).borderRadius(2)
                .backgroundColor(group === this.data.group ? this.primary() : Color.Transparent)
            }.onClick(() => this.action('group', group))
          }, (g: string) => g)
        }.padding({ left: 16, right: 16 })
      }.scrollable(ScrollDirection.Horizontal).scrollBar(BarState.Off).width('100%').height(50)

      Column() {
        Row({ space: 12 }) {
          Text(this.data.group).fontSize(17).fontWeight(FontWeight.Bold).fontColor(this.fg())
          Text(this.data.quotes.length + ' 只').fontSize(12).fontColor(this.mid())
          Blank()
          Text(this.data.group === '我的自选' ? '搜索与管理' : '成分依据').height(44)
            .fontSize(14).fontColor(this.primary())
            .onClick(() => this.action(this.data.group === '我的自选' ? 'manage' : 'groupInfo', ''))
        }.width('100%')
        Row() {
          Text('名称').fontSize(12).fontColor(this.mid()).layoutWeight(1).height(34)
            .onClick(() => this.action('watchSort', ''))
          Text(this.order(this.data.header, 'price')).fontSize(12).fontColor(this.mid()).height(34)
            .onClick(() => this.action('watchSort', 'price'))
          Text(this.order('涨跌幅', 'change')).width(82).textAlign(TextAlign.Center).margin({ left: 10 })
            .fontSize(12).fontColor(this.mid()).height(34).onClick(() => this.action('watchSort', 'change'))
        }.width('100%')
        List() {
          ForEach(this.data.quotes, (q: QuoteLine) => {
            ListItem() { this.quoteRow(q) }
          }, (q: QuoteLine) => q.code + q.last + q.percent + q.label + q.date)
        }.layoutWeight(1).width('100%').divider({ strokeWidth: 0.5, color: this.rule() })
      }.layoutWeight(1).padding({ left: 14, right: 14, top: 6 }).width('94%')
        .backgroundColor(this.paper()).borderRadius(16)
      Text(this.data.offline ? '离线收盘数据 · 暂无五档' : '北京时间 · 公开快照仅供研究')
        .fontSize(12).fontColor(this.mid()).height(35)
    }.width('100%').height('100%').backgroundColor(this.dark ? '#0E121B' : '#F3F5F9')
  }
}
