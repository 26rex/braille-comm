/**
 * 文本清洗服務
 * 語音斷句、語氣詞過濾、重複去重
 */

/** 常見語氣詞與冗餘詞 */
const FILLERS = ['啊', '呀', '嗯', '哦', '呃', '呢', '吧', '嘛', '啦', '噢', '喔', '誒']

/**
 * 清洗文本：
 * 1. 去除語氣詞
 * 2. 標點規整（斷句）
 * 3. 連續重複字去重（如「好好好」→「好」）
 */
export function cleanText(raw: string): string {
  let text = raw

  // 去語氣詞（僅獨立出現時去除）
  for (const f of FILLERS) {
    text = text.replace(new RegExp(`${f}+`, 'g'), (match, offset, str) => {
      // 若語氣詞前後無其他文字，視為純語氣，刪除
      const before = str[offset - 1]
      const after = str[offset + match.length]
      if (!before || !after || /[\s，。！？,.!?]/.test(before) || /[\s，。！？,.!?]/.test(after)) {
        return ''
      }
      return match
    })
  }

  // 連續重複字去重（3 個以上相同字合併為 1 個）
  text = text.replace(/([\u4e00-\u9fa5])\1{2,}/g, '$1')

  // 多餘空白規整
  text = text.replace(/\s+/g, ' ').trim()

  return text
}

/**
 * 斷句：按標點切分為短句（適配盲文點陣滾動刷新）
 * @param text 清洗後文本
 * @param maxLen 每段最大長度（對應盲文陣列單元數）
 */
export function splitText(text: string, maxLen = 8): string[] {
  const segments: string[] = []
  let current = ''

  for (const char of text) {
    current += char
    if (/[\s，。！？,.!?]/.test(char) && current.trim().length > 0) {
      segments.push(current.trim())
      current = ''
    } else if (current.length >= maxLen) {
      segments.push(current)
      current = ''
    }
  }
  if (current.trim().length > 0) {
    segments.push(current.trim())
  }

  return segments
}
