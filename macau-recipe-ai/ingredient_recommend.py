# -*- coding: utf-8 -*-
"""食材感知推薦：用戶講「我有雞肉／肌肉，有咩推薦」時，只揀真係用到嗰樣食材嘅菜。

設計重點（對應用戶投訴）：
- 舊版「推薦」只係隨機抽 4 道，完全冇睇用戶提到嘅食材，
  所以先會出現「講雞肉，推薦朱古力西多脆」呢種錯。
- 呢度改為：先由句子抽出食材 → 逐道菜檢查【食材表】有冇真係用到 →
  只由命中嘅菜度揀，並喺每張卡標明「用到：雞腿肉」等硬證據。
- 「肌肉」係 🎤 粵語語音辨識把「雞肉」認錯嘅常見結果，當成同一樣食材處理。
- 目錄入面搵唔到就老實講，唔會求其塞啲無關菜式畀用戶。

資料一律簡體：輸出會經 app.py 嘅 @app.after_request 統一轉港澳繁體。
"""

import random

from recipes import RECIPES

# words   = 用戶可能講嘅字眼（長詞優先，含語音錯字）
# match   = 食譜食材名入面出現，先算「真係用到」
# exclude = 干擾詞，食材名含佢就唔算（「雞蛋」唔係雞肉、「田雞」係蛙）
INGREDIENT_RULES = [
    {"key": "chicken", "label": "鸡肉", "words": [
        "鸡腿肉", "鸡胸肉", "三黄鸡", "清远鸡", "鸡腿", "鸡翼", "鸡翅", "鸡髀", "鸡脾",
        "鸡肉", "肌肉", "光鸡", "鲜鸡", "生鸡", "鸡"],
     "match": ["鸡腿", "鸡胸", "鸡翼", "鸡翅", "鸡肉", "三黄鸡", "清远鸡", "光鸡", "鸡髀", "鸡脾", "鸡"],
     "exclude": ["鸡蛋", "鸡高汤", "鸡脚", "鸡粉", "鸡精", "鸡汤", "鸡油", "鸡仔", "田鸡", "鸡粒"]},
    {"key": "egg", "label": "鸡蛋", "words": [
        "鸡蛋", "鸭蛋", "蛋液", "蛋黄", "蛋白", "鹌鹑蛋", "蛋"],
     "match": ["鸡蛋", "蛋黄", "蛋白", "蛋液", "鸭蛋", "鹌鹑蛋", "全蛋"],
     "exclude": ["鸡蛋仔", "蛋糕", "蛋卷", "蛋挞"]},
    {"key": "pork", "label": "猪肉", "words": [
        "五花肉", "猪扒", "猪排", "猪腩", "猪柳", "猪肉", "猪绞肉", "免治猪肉", "猪"],
     "match": ["猪扒", "猪排", "猪肉", "猪腩", "五花肉", "猪柳", "猪脚", "猪筒骨", "猪骨",
               "猪耳", "猪肝", "猪肠", "猪手", "猪肋排", "猪绞肉", "猪"],
     "exclude": ["猪油"]},
    {"key": "beef", "label": "牛肉", "words": [
        "牛腩", "牛柳", "牛筋", "牛腱", "肥牛", "牛肉", "牛杂", "牛"],
     "match": ["牛肉", "牛腩", "牛柳", "牛筋", "牛杂", "牛肋", "肥牛", "牛腱", "牛尾", "牛排"],
     "exclude": ["牛油", "牛奶", "牛乳"]},
    {"key": "shrimp", "label": "虾", "words": [
        "虾仁", "鲜虾", "大虾", "基围虾", "虾米", "虾"],
     "match": ["虾仁", "鲜虾", "虾", "虾子", "虾米", "虾皮", "基围虾"],
     "exclude": ["虾酱", "虾油", "虾粉"]},
    {"key": "crab", "label": "蟹", "words": ["肉蟹", "水蟹", "蟹肉", "蟹"],
     "match": ["肉蟹", "水蟹", "蟹", "蟹肉", "蟹粉"], "exclude": []},
    {"key": "fish", "label": "鱼", "words": [
        "马介休", "咸鳕鱼", "鳕鱼", "鱼片", "鱼柳", "鱼肉", "鲜鱼", "鱼"],
     "match": ["马介休", "鳕鱼", "鱼", "鱼片", "鱼柳", "鲮鱼", "鲩鱼", "草鱼", "沙丁鱼",
               "九肚鱼", "鲈鱼", "鱼腩", "鱿鱼", "吞拿鱼"],
     "exclude": ["鱼露", "鱼汤", "鱼粉", "鱼胶"]},
    {"key": "duck", "label": "鸭", "words": ["鸭腿", "鸭肉", "烧鸭", "鸭"],
     "match": ["鸭腿", "鸭肉", "鸭", "烧鸭"], "exclude": ["鸭蛋"]},
    {"key": "potato", "label": "薯仔", "words": ["马铃薯", "土豆", "薯仔", "薯丝"],
     "match": ["土豆", "薯仔", "马铃薯", "薯丝"], "exclude": []},
    {"key": "tomato", "label": "番茄", "words": ["西红柿", "番茄", "蕃茄"],
     "match": ["番茄", "西红柿", "蕃茄"], "exclude": ["番茄酱", "番茄膏"]},
    {"key": "onion", "label": "洋葱", "words": ["洋葱", "干葱"],
     "match": ["洋葱", "干葱"], "exclude": []},
    {"key": "coconut", "label": "椰汁", "words": ["椰浆", "椰汁", "椰奶", "椰丝", "椰蓉", "椰子"],
     "match": ["椰浆", "椰汁", "椰奶", "椰丝", "椰蓉", "椰子"], "exclude": []},
    {"key": "milk", "label": "牛奶", "words": [
        "淡奶油", "全脂牛奶", "炼乳", "鲜奶", "牛奶", "淡奶", "奶油", "奶"],
     "match": ["牛奶", "淡奶", "炼乳", "鲜奶", "淡奶油", "奶油", "奶粉", "全脂"],
     "exclude": []},
    {"key": "flour", "label": "面粉", "words": [
        "低筋面粉", "高筋面粉", "中筋面粉", "糯米粉", "面粉", "生粉", "澄面"],
     "match": ["面粉", "低筋", "高筋", "中筋", "糯米粉", "澄面", "生粉"],
     "exclude": ["面包糠"]},
    {"key": "rice", "label": "米", "words": [
        "隔夜米饭", "丝苗米", "糯米", "米饭", "大米", "白米", "米"],
     "match": ["大米", "米饭", "丝苗米", "糯米", "隔夜米饭", "白米"],
     "exclude": ["米粉", "米通", "米酒", "米醋"]},
    {"key": "cheese", "label": "芝士", "words": ["马苏里拉", "车打芝士", "芝士", "奶酪"],
     "match": ["芝士", "奶酪", "马苏里拉", "车打"], "exclude": []},
    {"key": "chocolate", "label": "朱古力", "words": ["巧克力", "朱古力", "可可粉"],
     "match": ["巧克力", "朱古力", "可可"], "exclude": []},
    {"key": "peanut", "label": "花生", "words": ["花生酱", "花生"],
     "match": ["花生", "花生酱"], "exclude": ["花生油"]},
    {"key": "almond", "label": "杏仁", "words": ["杏仁"],
     "match": ["杏仁"], "exclude": []},
    {"key": "walnut", "label": "合桃", "words": ["核桃", "合桃", "核桃仁"],
     "match": ["核桃", "合桃"], "exclude": []},
    {"key": "sesame", "label": "芝麻", "words": ["芝麻", "白芝麻", "黑芝麻"],
     "match": ["芝麻"], "exclude": []},
    {"key": "redbean", "label": "红豆", "words": ["红豆", "豆沙"],
     "match": ["红豆", "豆沙"], "exclude": []},
    {"key": "pumpkin", "label": "南瓜", "words": ["南瓜"], "match": ["南瓜"], "exclude": []},
    {"key": "taro", "label": "芋头", "words": ["芋头", "芋蓉"], "match": ["芋头", "芋"], "exclude": []},
    {"key": "sweetpotato", "label": "番薯", "words": ["番薯", "红薯", "地瓜"],
     "match": ["番薯", "红薯", "地瓜"], "exclude": []},
    {"key": "chestnut", "label": "栗子", "words": ["栗子"], "match": ["栗子"], "exclude": []},
    {"key": "curry", "label": "咖喱", "words": ["黄姜粉", "姜黄粉", "咖喱粉", "咖喱"],
     "match": ["咖喱", "黄姜粉", "姜黄"], "exclude": []},
    {"key": "tofu", "label": "豆腐", "words": ["豆腐", "嫩豆腐", "板豆腐"],
     "match": ["豆腐"], "exclude": []},
    {"key": "bread", "label": "面包", "words": ["方包", "吐司", "餐包", "面包", "麵包"],
     "match": ["方包", "吐司", "餐包", "面包"], "exclude": ["面包糠"]},
    {"key": "butter", "label": "牛油", "words": ["黄油", "牛油", "无盐黄油"],
     "match": ["黄油", "牛油"], "exclude": []},
    {"key": "garlic", "label": "蒜", "words": ["蒜蓉", "蒜头", "蒜"],
     "match": ["蒜"], "exclude": []},
    {"key": "ginger", "label": "姜", "words": ["姜", "老姜", "姜蓉"],
     "match": ["姜"], "exclude": ["姜黄"]},
    {"key": "scallion", "label": "葱", "words": ["葱花", "小葱", "葱"],
     "match": ["葱"], "exclude": []},
]

# 全局按字數長→短，保證「雞肉」唔會被單字「雞」抢走、「雞蛋」唔會被「雞」抢走
_WORD_INDEX = sorted(
    ((w, rule) for rule in INGREDIENT_RULES for w in rule["words"]),
    key=lambda x: -len(x[0]),
)

# 只喺「用现有食材问可以做什么」嘅语境触发。
# 唔用「做／煮／整／有」單字，避免「我想做蛋糕」「蛋撞用咩粉」呢類點菜句被搶走。
_STRONG_INTENT = (
    "推荐", "推介", "介绍", "有咩", "有啥", "咩好", "乜好", "可以做什么", "可以做咩", "可以做乜",
    "做什么好", "做咩好", "做乜好", "煮咩", "煮乜", "整咩", "整乜", "食咩", "食乜",
    "食谱", "食譜", "点算", "點算",
)
_CONTEXT_WORDS = (
    "我有", "屋企有", "雪柜有", "雪櫃有", "淨返", "净返", "净低", "剩低", "剩返", "剩",
    "買咗", "买咗", "点用", "點用", "我用", "屋企", "雪柜", "雪櫃",
)


def extract_ingredient_query(text):
    """由用戶句子抽出食材；唔係食材語境或非食材就返回 None。"""
    t = (text or "").strip()
    if not t or len(t) > 60:
        return None
    if not (any(w in t for w in _STRONG_INTENT) or any(w in t for w in _CONTEXT_WORDS)):
        return None
    for word, rule in _WORD_INDEX:
        if word in t:
            return {"rule": rule, "word": word}
    return None


def match_recipe_ingredients(recipe, rule):
    """返回呢道菜【食材表】入面真係用到嘅食材名；冇就返回空 list。

    只信食材表，唔信用菜名／標籤，避免「朱古力西多脆」呢類靠名字撞字嘅誤判。
    """
    found = []
    for ing in recipe.get("ingredients", []):
        name = str(ing.get("name", ""))
        if not name:
            continue
        if any(x in name for x in rule["exclude"]):
            continue
        if any(m in name for m in rule["match"]):
            found.append(name)
    return found


def find_matching_recipes(rule):
    """全庫篩出真係用到呢樣食材嘅菜，返回 [(recipe, [食材名...]), ...]。"""
    hits = []
    for r in RECIPES:
        found = match_recipe_ingredients(r, rule)
        if found:
            hits.append((r, found))
    return hits


def _pick_diverse(hits, n):
    pool = list(hits)
    random.shuffle(pool)
    picks, seen_cat, seen_id = [], set(), set()
    for r, found in pool:
        cat = r.get("category") or "其他"
        if cat in seen_cat or r["id"] in seen_id:
            continue
        picks.append((r, found))
        seen_cat.add(cat)
        seen_id.add(r["id"])
        if len(picks) >= n:
            break
    if len(picks) < n:
        for r, found in pool:
            if r["id"] in seen_id:
                continue
            picks.append((r, found))
            seen_id.add(r["id"])
            if len(picks) >= n:
                break
    return picks


def build_ingredient_recommend_payload(text, n=4):
    """食材驅動推薦應答；唔係食材語境返回 None（交返原有推薦邏輯）。"""
    q = extract_ingredient_query(text)
    if not q:
        return None
    rule = q["rule"]
    label = rule["label"]
    hits = find_matching_recipes(rule)
    total = len(RECIPES)

    if not hits:
        return {
            "type": "recommend",
            "mode": "ingredient_empty",
            "total": total,
            "ingredient": label,
            "matched_count": 0,
            "reply": (
                f"已确认您提及的食材为【{label}】。在现有的 {total} 道澳门传统菜中，"
                f"暂无以{label}为主料的菜式；本助手不会推荐无关的菜式。\n"
                f"如需以{label}入菜，请点选下方选项，将即时为您生成一份澳门风味做法，用量会标明为估算值。"
            ),
            "items": [],
            "fallback_label": f"以【{label}】即兴配一道澳门风味菜",
            "fallback_prompt": f"用{label}做一道澳门风味菜",
        }

    picks = _pick_diverse(hits, n)
    items = []
    for r, found in picks:
        intro = " ".join((r.get("intro") or "").split())
        items.append({
            "code": r.get("code", ""),
            "name": r["name"],
            "emoji": r.get("emoji") or "🍽️",
            "category": r.get("category") or "",
            "time": r.get("time") or "",
            "difficulty": r.get("difficulty") or "",
            "reason": intro[:34] + ("…" if len(intro) > 34 else ""),
            "match": "、".join(found[:3]),
        })

    return {
        "type": "recommend",
        "mode": "ingredient",
        "total": total,
        "ingredient": label,
        "matched_count": len(hits),
        "reply": (
            f"您提及的食材为【{label}】。在 {total} 道澳门传统菜中，"
            f"已筛选出确实使用{label}的 {len(items)} 道（共 {len(hits)} 道符合）。\n"
            f"每张卡片均标明所用食材，不会推荐不含{label}的菜式；点选即可取得完整食谱。"
        ),
        "items": items,
    }
