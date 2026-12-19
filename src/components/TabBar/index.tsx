import { View, Text } from '@tarojs/components'
import Taro from '@tarojs/taro'
import './index.scss'

interface TabBarProps {
  /** 頁面識別；舊頁（input/device）仍可傳入，會歸到「工具」或不高亮 */
  current: 'call' | 'input' | 'braille' | 'device' | 'intro' | 'tools' | 'settings'
}

/** 3 個主 tab：溝通現場／工具／科普。設定是獨立入口，不佔 tab。 */
const TABS = [
  { key: 'call', label: '溝通', path: '/pages/call/index' },
  { key: 'tools', label: '工具', path: '/pages/braille/index' },
  { key: 'intro', label: '科普', path: '/pages/intro/index' },
] as const

/** 舊頁面的 current 值對應到新的作用中 tab */
const ALIAS: Record<string, string> = {
  braille: 'tools',
  input: 'tools',
  device: 'tools',
  settings: ''
}

/**
 * 底部導航欄（自定義，純 CSS 圖標，避免 emoji 在部分環境不渲染）
 */
export default function TabBar({ current }: TabBarProps) {
  const active = Object.prototype.hasOwnProperty.call(ALIAS, current) ? ALIAS[current] : current

  const go = (key: string, path: string) => {
    if (key === active) return
    Taro.redirectTo({ url: path })
  }

  const openSettings = () => {
    if (current === 'settings') return
    Taro.navigateTo({ url: '/pages/settings/index' })
  }

  return (
    <View className='tab-bar'>
      {TABS.map((t) => (
        <View
          key={t.key}
          className={`tab-item ${t.key === active ? 'tab-active' : ''}`}
          onClick={() => go(t.key, t.path)}
        >
          <View className={`tab-icon tab-icon--${t.key}`}>
            {t.key === 'call' && <View className='wave-mini' />}
            {(t.key === 'tools' || t.key === 'intro') && (
              <View className={t.key === 'tools' ? 'braille-mini' : 'book-mini'}>
                {t.key === 'tools' ? (
                  <>
                    <View className='bm-dot bm-1' /><View className='bm-dot bm-2' />
                    <View className='bm-dot bm-3' /><View className='bm-dot bm-4' />
                    <View className='bm-dot bm-5' /><View className='bm-dot bm-6' />
                  </>
                ) : (
                  <>
                    <View className='book-page book-page--l' />
                    <View className='book-page book-page--r' />
                  </>
                )}
              </View>
            )}
          </View>
          <Text className='tab-label'>{t.label}</Text>
        </View>
      ))}

      {/* 設定為獨立入口，不是第 4 個 tab */}
      <View className='tab-utility' onClick={openSettings}>
        <View className='gear-mini' />
        <Text className='tab-utility-label'>設定</Text>
      </View>
    </View>
  )
}
