/* 澳門風味 · 功能引導懸浮元件 —— 功能設定檔
 * ---------------------------------------------------------------------------
 * 本檔僅存放「資料」，不含任何邏輯。日後要新增／修改／刪除引導功能，
 * 直接改下方 FEATURE_GUIDE_CONFIG.items 陣列即可，無須改動元件程式碼。
 *
 * 每一項功能支援的欄位：
 *   id      {string} 必填且唯一；供 FeatureGuide.removeItem / updateItem 定位
 *   icon    {string} 一個 emoji 或短字符，顯示於圖示格
 *   title   {string} 功能標題（即時顯示，不套用打字機）
 *   text    {string} 功能說明（打字機逐字輸出的內文）
 *   action  {object} 選填，格式 { label, text }。顯示「試一試」按鈕，
 *                    點擊後把 text 填入 inputSelector 指定的輸入框，並派發
 *                    feature-guide:try 事件供頁面自行擴充。
 *                    若該功能尚未接入後端，設為 null 即可僅作展示。
 *
 * 預留擴充：系統尚有其他功能，日後可直接加入 items，無須改元件，例如
 *   語音輸入與語音播報、菜譜目錄筆畫查詢、MC 編號查詢、
 *   目錄外菜式 AI 即時生成、所需廚具清單、按食材推薦、份量自動換算、
 *   過敏原與特殊人群注意事項、打字機逐字輸出、食譜卡分段浮現…等。
 *
 * 亦可在執行期透過 API 增刪改：
 *   FeatureGuide.addItem({ id:'voice', icon:'🎤', title:'語音輸入', text:'…' });
 *   FeatureGuide.updateItem('low-salt-sugar', { text:'新文案' });
 *   FeatureGuide.removeItem('allergen-avoid');
 *   FeatureGuide.setItems([...]);   // 整體替換
 * --------------------------------------------------------------------------- */
window.FEATURE_GUIDE_CONFIG = {

  /* 吉祥物：src 填入自訂圖片網址；留空則使用元件內建的藍白瓷磚佔位圖形。
     例：src: '/static/mascot.png'。替換圖片不須改動任何元件程式碼。 */
  mascot: {
    src: '',
    alt: '澳門風味功能導覽小助手',
    emoji: '🧑‍🍳'          // 佔位圖形中央顯示的字符
  },

  title: '功能導覽',
  inputSelector: '#userInput',   // 「試一試」把示例提問填入的輸入框
  autoOpen: true,                // 首次載入時自動展開氣泡
  rememberCollapsed: false,      // true = 以 localStorage 記住使用者的收起狀態

  /* 打字機與輪播節奏（毫秒） */
  startDelay: 900,               // 載入後延遲多久開始播放
  typeSpeed: 26,                 // 每字間隔
  maxTypeDuration: 2600,         // 長句自動加速，令整段不超過此總時長
  holdTime: 3600,                // 一段顯示完畢後停留多久才切換下一條
  gapTime: 260,                  // 切換時的短暫淡出間隔

  /* ★ 功能列表：目前先以兩項作為示例資料，之後直接在此陣列增刪改 */
  items: [
    {
      id: 'low-salt-sugar',
      icon: '🧂',
      title: '少鹽少糖調整',
      text: '提問時註明高血壓、糖尿病或銀髮族，系統會主動調降食鹽與精製糖，並列出減量比例、替換原因，以及天然香草、檸檬汁等替代方案。',
      action: {
        label: '試一試',
        text: '我有高血壓同糖尿病，想做葡式蛋撻，少鹽少糖'
      }
    },
    {
      id: 'allergen-avoid',
      icon: '🥜',
      title: '按過敏原避開推薦',
      text: '說明需要避開的過敏原，系統會參考食譜的過敏原標示，協助揀選較合適的菜式；每道食譜亦會列明蛋、乳製品、麩質、堅果、甲殼類等注意事項。',
      action: {
        label: '試一試',
        text: '我對花生同甲殼類過敏，有邊幾道菜適合？'
      }
    }
  ]
};
