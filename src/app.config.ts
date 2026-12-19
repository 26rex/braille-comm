/**
 * 直接導出配置對象（defineAppConfig 僅為類型輔助，
 * 此處避免引入 @tarojs/taro 以防 esbuild 預編譯時 bundle 運行時宏報錯）
 */
export default {
  pages: [
    'pages/call/index',
    'pages/input/index',
    'pages/braille/index',
    'pages/device/index',
    'pages/intro/index',
    'pages/settings/index',
  ],
  window: {
    backgroundTextStyle: 'light',
    navigationBarBackgroundColor: '#fff',
    navigationBarTitleText: '語音轉盲文溝通',
    navigationBarTextStyle: 'black'
  },
  /**
   * 注意：錄音（scope.record）與藍牙（scope.bluetooth）權限由小程序在
   * 運行時經 wx.authorize / 接口調用時彈窗請求，不能寫進 app.json 的
   * permission（合法 key 僅 scope.userLocation 系列），否則會報
   * invalid app.json permission 導致整個 App 無法載入（白屏）。
   * 預設豎屏不需要 deviceOrientation（app.json 無此欄位，頁面級為 pageOrientation）。
   */
  requiredBackgroundModes: ['audio'],
  /**
   * 同聲傳譯插件（wx069ba97219f66d99）需要在小程序後台「設置 → 第三方設置 → 插件管理」
   * 申請通過後才能宣告，否則模擬器啟動時會報：
   *   Plug in is not authorized to use / user uin can not visit app
   *
   * 因此改為按需開啟（詳見 docs/wechat-si-plugin.md）：
   *   有插件授權 → bun run dev:weapp:si（等於 ENABLE_WECHAT_SI=1）
   *   尚無授權   → bun run dev:weapp（src/services/asr.ts 連 requirePlugin
   *                都不會呼叫，直接走錄音＋雲函數 asr 識別，
   *                見 docs/cloud-asr-setup.md）
   */
  ...(process.env.ENABLE_WECHAT_SI === '1'
    ? {
        plugins: {
          WechatSI: {
            version: '0.3.6',
            provider: 'wx069ba97219f66d99'
          }
        }
      }
    : {})
}
