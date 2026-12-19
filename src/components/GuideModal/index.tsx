import { View, Text } from '@tarojs/components'
import Taro from '@tarojs/taro'
import './index.scss'

const STEPS = [
  { title: '聽 · 對方說話', desc: '語音轉成文字，顯示在上方「聽」區' },
  { title: '讀 · 指尖閱讀', desc: '文字編碼成六點盲文，顯示在下方「讀」區' },
  { title: '回 · 即時回話', desc: '用快捷語或六點鍵盤，語音播報給對方' },
]

/**
 * 開場引導彈窗：產品故事 + 三步說明（僅首次進入顯示）
 * 文案對應「雙軌對話」版面：聽 → 讀 → 回，一屏閉環。
 */
export default function GuideModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  if (!visible) return null

  const close = () => {
    Taro.setStorageSync('guideShown', true)
    onClose()
  }

  return (
    <View className='guide-mask' onClick={close}>
      <View className='guide-modal' onClick={e => e.stopPropagation()}>
        <Text className='guide-icon'>⠿⠿⠿</Text>
        <Text className='guide-title'>讓對話能被觸摸</Text>
        <Text className='guide-story'>
          盲聾人士無法透過視覺或聽覺與遠方親友溝通。本作品把語音轉成可觸摸的標準盲文，
          並讓對方能即時回話——聽、讀、回都在同一屏完成。
        </Text>

        <View className='guide-steps'>
          {STEPS.map((s, i) => (
            <View key={i} className='guide-step'>
              <View className='step-num'><Text className='step-num-text'>{i + 1}</Text></View>
              <View className='step-body'>
                <Text className='step-title'>{s.title}</Text>
                <Text className='step-desc'>{s.desc}</Text>
              </View>
            </View>
          ))}
        </View>

        <View className='guide-btn' onClick={close}>
          <Text className='guide-btn-text'>開始溝通</Text>
        </View>
      </View>
    </View>
  )
}
