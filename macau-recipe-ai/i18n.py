# -*- coding: utf-8 -*-
"""全站繁體中文支援（零依賴，詞典已內嵌喺 zhconv/ 目錄）。

設計原則 —— 唔郁資料、只郁「輸入」同「輸出」：

1. 219 道菜嘅資料檔（recipes*.py）一律保持簡體。
   原因：菜名同時用於別名匹配，而 catalog_index.py 嘅筆畫表係按簡體
   首字筆畫計，編號亦係「目錄序＝編號序」。改資料會連帶搞亂排序、
   「X 畫」篩選同 MC 編號，風險太大，所以完全唔郁。

2. 輸入層 to_simplified()：使用者可能打繁體（澳門習慣）、簡體，
   或者用 🎤 語音輸入（zh-HK 辨識結果係繁體）。統一先歸一成簡體，
   再交畀原有 parse_user_request / 推薦詞／話題守門判斷，
   確保「豬扒包」「猪扒包」都係點到同一道菜。

3. 輸出層 to_traditional()：所有回傳畀前端嘅 JSON 文字經
   @app.after_request 統一轉繁體，令食材、步驟、傳統做法、安全提醒、
   推薦卡、狀態列、錯誤提示全部顯示繁體；AI 即場生成嘅內容亦一樣。

4. 前端 index.html / app.js 嘅硬編碼文案已直接寫成繁體。

轉換用詞組級最長匹配（zhconv 詞典），唔係逐字硬換，
所以「乾／幹」「發／髮」「麵／面」呢類一簡對多繁唔會搞錯。
"""

from zhconv import convert as _convert

_TARGET = "zh-hk"     # 港澳繁體：保留「吃」、用「這裏」，唔會變台灣腔「喫」
_SOURCE = "zh-hans"

# 港澳／澳門慣用寫法補充：通用詞典對以下詞會轉錯或轉唔到。
# key = 簡體原文，value = 目標繁體；交畀 zhconv 嘅 update 機制做最長匹配覆蓋。
# 例：「干炒牛河」通用詞典會誤作「幹炒」，澳門正確寫法係「乾炒」；
#     「竹升面」嘅「昇／麵」係本地麵食專用字。
_LOCAL_FIX = {
    # 麵食／菜名
    # 專名／港澳用字保護
    "里斯本": "里斯本", "裏斯本": "里斯本", "喫": "吃",
    "竹升面": "竹昇麵", "牛腩面": "牛腩麵", "水饺面": "水餃麵",
    "车仔面": "車仔麵", "面粉": "麵粉", "面团": "麵團",
    "面条": "麵條", "和面": "和麵", "擀面": "擀麵",
    # 方位詞嘅「面」唔係「麵」：避免「下面／上面」被轉成「下麵／上麵」
    "下面": "下面", "上面": "上面", "前面": "前面", "后面": "後面",
    "外面": "外面", "对面": "對面", "里面": "裏面",
    # 「乾」唔係「幹」
    "干炒牛河": "乾炒牛河", "干免治": "乾免治",
    "抹干": "抹乾", "晾干": "晾乾", "风干": "風乾",
    "晒干": "曬乾", "干身": "乾身", "干葱": "乾蔥",
}

# 輸出後處理：zhconv 的 zh-hk 詞表會把規範繁體「說／脫／溫／群」
# 轉成異體或日文漢字（説／脱／温／羣），無論輸入原本是簡是繁皆然。
# 若把這些單字放進 _LOCAL_FIX，反而會造成繁→簡的反向破壞，
# 因此改為轉換後純字串替換：只影響輸出，不污染詞表與 to_simplified。
_OUTPUT_FIX = (
    ("説明", "說明"), ("説", "說"),
    ("面丝", "麵絲"), ("面絲", "麵絲"),
    ("黄姜", "黃薑"), ("黃姜", "黃薑"),
    ("姜", "薑"),
    ("温", "溫"), ("脱", "脫"), ("羣", "群"),
)


def to_traditional(text):
    """簡體／混合中文 → 繁體。非字串原樣返回。"""
    if not isinstance(text, str) or not text:
        return text
    out = _convert(text, _TARGET, _LOCAL_FIX)
    for wrong, right in _OUTPUT_FIX:
        out = out.replace(wrong, right)
    return out


def to_simplified(text):
    """繁體 → 簡體（輸入歸一用）。繁→簡多對一，無歧義。"""
    if not isinstance(text, str) or not text:
        return text
    return _convert(text, _SOURCE)


def convert_obj(obj):
    """遞歸把 dict/list 內所有「值」轉繁體；key 保持不動。

    JSON 欄位名（type / mode / code / recipe …）一律係英文，
    唔轉 key 可以避免破壞前端判斷邏輯。
    """
    if isinstance(obj, str):
        return to_traditional(obj)
    if isinstance(obj, dict):
        return {k: convert_obj(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [convert_obj(v) for v in obj]
    return obj
