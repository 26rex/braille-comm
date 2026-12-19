import { View } from '@tarojs/components'
import './index.scss'

interface BrailleCellProps {
  /** 6 位點位狀態，index 0~5 對應點位 1~6 */
  dots: boolean[]
  /** 尺寸檔位；xl 供通話頁「讀」區首屏大字使用 */
  size?: 'sm' | 'md' | 'lg' | 'xl'
}

/**
 * 單個盲文六點位單元組件
 * 佈局：左列 1/2/3，右列 4/5/6
 * 尺寸完全由 CSS class 控制（避免 rpx 內聯樣式在 H5 端失效）
 */
export default function BrailleCell({ dots, size = 'md' }: BrailleCellProps) {
  // 6 個點位的行列位置 [col, row]，順序對應點位 1~6
  const positions: Array<[number, number]> = [
    [1, 1], [2, 1],
    [1, 2], [2, 2],
    [1, 3], [2, 3],
  ]

  return (
    <View className={`braille-cell braille-cell--${size}`}>
      {positions.map(([col, row], i) => (
        <View
          key={i}
          className={`dot dot-pos-${col}-${row} ${dots[i] ? 'dot-raise' : 'dot-flat'}`}
        />
      ))}
    </View>
  )
}
