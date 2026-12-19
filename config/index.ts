import { defineConfig } from '@tarojs/cli'

import devConfig from './dev'
import prodConfig from './prod'

export default defineConfig<'webpack5'>(async (merge, { command, mode }) => {
  const baseConfig = {
    projectName: 'braille-comm',
    date: '2026-11-4',
    designWidth: 750,
    deviceRatio: {
      640: 2.34 / 2,
      750: 1,
      375: 2,
      828: 1.81 / 2
    },
    sourceRoot: 'src',
    outputRoot: process.env.TARO_OUT_DIR || 'dist',
    plugins: [],
    /**
     * 編譯期常量注入。
     *
     * 小程序運行時沒有 process 全域物件，src/ 裡絕對不能寫 process.env.TARO_APP_*，
     * webpack 不會替換這種自訂變數，會直接拋 ReferenceError: process is not defined，
     * 導致 app.js 載入失敗、所有頁面註冊不了（報 "Page xxx has not been registered yet"）。
     *
     * 用法：TARO_APP_CLOUD_ENV=cloud1-xxxx bun run dev:weapp
     */
    defineConstants: {
      __CLOUD_ENV_ID__: JSON.stringify(process.env.TARO_APP_CLOUD_ENV || ''),
      /**
       * 同聲傳譯插件開關，與 app.config.ts 的 plugins 注入條件一致。
       * 預設不啟用：小程序端連 requirePlugin 都不會呼叫，避免教育版
       * 因未授權插件在控制台拋錯。要啟用請跑 bun run dev:weapp:si。
       */
      __ENABLE_WECHAT_SI__: JSON.stringify(process.env.ENABLE_WECHAT_SI === '1' ? '1' : ''),
      /**
       * 雲函數 HTTP 網關的 base URL（學校未認證、小程序端 wx.cloud 不可用時走這條）。
       * 例：TARO_APP_ASR_HTTP_BASE=https://xxx.ap-shanghai.app.tcloudbase.com bun run dev:weapp
       * 留空時 src/services/asr.ts 會用內建的環境預設值。
       */
      __ASR_HTTP_BASE__: JSON.stringify(process.env.TARO_APP_ASR_HTTP_BASE || '')
    },
    copy: {
      patterns: [],
      options: {}
    },
    framework: 'react',
    compiler: {
      type: 'webpack5',
      prebundle: { enable: false }
    },
    cache: { enable: false },
    mini: {
      /**
       * 多頁 entry 各自引入共用元件樣式，webpack 要求所有 entry 的 CSS 模組順序
       * 完全一致，否則拋 "Conflicting order"。各元件 scss 選擇器互不重疊，順序
       * 不影響外觀，故關閉此警告；順序一致性仍由各頁 import 順序維持。
       */
      miniCssExtractPluginOption: {
        ignoreOrder: true
      },
      postcss: {
        pxtransform: { enable: true, config: {} },
        cssModules: {
          enable: false,
          config: {
            namingPattern: 'module',
            generateScopedName: '[name]__[local]___[hash:base64:5]'
          }
        }
      }
    },
    h5: {
      publicPath: '/',
      // 同 mini：多頁 CSS 順序不影響外觀，關閉 Conflicting order 警告
      miniCssExtractPluginOption: {
        ignoreOrder: true
      },
      staticDirectory: 'static',
      router: { mode: 'hash' },
      postcss: {
        autoprefixer: { enable: true, config: {} },
        cssModules: {
          enable: false,
          config: {
            namingPattern: 'module',
            generateScopedName: '[name]__[local]___[hash:base64:5]'
          }
        }
      }
    }
  }

  if (process.env.NODE_ENV === 'development') {
    return merge({}, baseConfig, devConfig)
  }
  return merge({}, baseConfig, prodConfig)
})
