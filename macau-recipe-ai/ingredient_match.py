# -*- coding: utf-8 -*-
"""「我手上有某些食材」意图识别与菜谱配对。

用户经常不会直接讲菜名，而是说：
    我有猪扒和面包 / 我手头有猪扒和面包 / 现在有猪扒还有面包
    手上有鸡蛋和面粉 / 还有虾和云吞皮
此时应识别为「食材清单」，再按手头食材去菜谱库找最合适的菜式，
而不是把整句话当成菜名交给库外菜生成分支。
"""

import re

from recipes import RECIPES

# 出现这些说法，表示用户在报告手上的食材，而不是点名做某道菜
_INVENTORY_MARKERS = (
    "我现在有", "我而家有", "我依家有", "我有", "我仲有", "仲有", "还有",
    "又有", "手上有", "手头有", "手上得", "剩下", "剩咗", "买咗", "買咗",
    "有啲", "有些", "准备咗", "準備咗", "拎咗", "揾到", "搵到",
)

# 否定词：出现时不当作「有食材」
_NEGATIVE_MARKERS = ("没有", "冇", "無", "无", "唔係", "不是", "未买", "未買")

# 连接词与分隔符，仅用于展示时切分食材短语
_CONNECTORS = re.compile(
    r"同埋|同|和|与|以及|加埋|加上|再加|仲有|还有|还有啲|同啲|跟|、|，|,|/|\s"
)

# 规范食材名 -> 各种说法（长词在前，避免短词抢先匹配）
INGREDIENT_ALIASES = {
    "猪扒": ("带骨猪扒", "猪扒包面包", "猪扒", "豬扒", "豬扒包", "猪排", "pork chop"),
    "面包": ("葡式餐包仔", "猪扒包面包", "餐包仔", "餐包", "面包糠", "面包", "麵包",
             "多士", "吐司", "牛角包", "bun", "bread"),
    "鸡蛋": ("鸡蛋", "雞蛋", "蛋黄", "蛋黃", "蛋", "egg"),
    "面粉": ("低筋面粉", "高筋面粉", "中筋面粉", "面粉", "麵粉", "flour"),
    "米饭": ("米饭", "米飯", "白饭", "白飯", "饭", "飯", "rice"),
    "大米": ("大米", "稻米", "米", "rice"),
    "土豆": ("马铃薯", "馬鈴薯", "土豆", "洋芋", "potato"),
    "洋葱": ("洋葱", "洋蔥", "onion"),
    "椰浆": ("椰浆", "椰漿", "椰奶", "coconut milk"),
    "咖喱": ("咖喱粉", "咖喱", "curry"),
    "猪肉": ("猪绞肉", "豬絞肉", "猪肉", "豬肉", "瘦肉", "排骨"),
    "牛肉": ("牛腩", "牛肚", "牛筋", "牛肉", "beef"),
    "鸡肉": ("鸡腿肉", "鸡腿", "雞腿", "鸡翼", "雞翼", "鸡肉", "雞肉", "chicken"),
    "鸭肉": ("鸭腿肉", "鸭腿", "鴨腿", "鸭肉", "鴨肉", "duck"),
    "虾": ("鲜虾仁", "鲜虾", "蝦仁", "虾仁", "虾", "蝦", "shrimp", "prawn"),
    "鱼": ("鳕鱼", "鱈魚", "鱼肉", "魚肉", "鱼", "魚", "fish"),
    "蟹": ("水蟹", "蟹肉", "蟹盖", "蟹蓋", "蟹", "crab"),
    "豆腐": ("豆腐", "tofu"),
    "牛奶": ("纯牛奶", "牛奶", "鮮奶", "鲜奶", "milk"),
    "淡奶油": ("淡奶油", "淡忌廉", "cream"),
    "糖": ("细砂糖", "砂糖", "糖粉", "麦芽糖", "冰糖", "白糖", "糖", "sugar"),
    "黄油": ("黄油", "牛油", "butter"),
    "芝士": ("马苏里拉芝士", "车打芝士", "芝士", "起司", "cheese"),
    "番茄": ("番茄酱", "小番茄", "番茄", "西红柿", "tomato"),
    "青菜": ("青菜", "菜心", "生菜", "菠菜", "白菜", "蔬菜"),
    "杏仁": ("杏仁粉", "杏仁片", "杏仁", "almond"),
    "花生": ("花生米", "花生", "peanut"),
    "绿豆粉": ("绿豆粉", "綠豆粉", "mung bean"),
    "消化饼": ("消化饼", "消化餅", "饼干", "餅乾", "biscuit"),
    "竹升面": ("竹升面", "竹昇面", "碱水面", "面条", "麵條", "面", "麵", "noodle"),
    "云吞皮": ("云吞皮", "雲吞皮", "wonton"),
    "马介休": ("马介休", "馬介休", "咸鳕鱼", "鹹鱈魚", "bacalhau"),
    "火腿": ("火腿", "ham"),
    "腊肠": ("腊肠", "臘腸", "香肠"),
    "葱": ("葱花", "葱", "蔥", "scallion"),
    "姜": ("姜丝", "姜", "薑", "ginger"),
    "蒜": ("蒜蓉", "蒜", "garlic"),
    "橄榄油": ("橄榄油", "橄欖油", "olive oil"),
    "油": ("食用油", "菜油", "花生油", "油", "oil"),
    "盐": ("食盐", "粗盐", "海盐", "盐", "鹽", "salt"),
    "椰菜": ("椰菜", "高丽菜", "卷心菜"),
    "咖啡": ("黑咖啡", "咖啡", "coffee"),
    "茶": ("丝袜奶茶", "奶茶", "茶汤", "茶叶", "茶", "tea"),
}


def _norm(text):
    return (text or "").strip().lower().replace(" ", "")


def detect_ingredients(text):
    """从用户输入中抽出食材规范名（按出现顺序去重）。"""
    source = _norm(text)
    found = []
    # 长别名优先，避免「猪扒」抢掉「猪扒包面包」这类更具体的说法
    pairs = []
    for canonical, aliases in INGREDIENT_ALIASES.items():
        for alias in aliases:
            pairs.append((len(_norm(alias)), canonical, _norm(alias)))
    pairs.sort(key=lambda x: -x[0])
    occupied = []
    for _, canonical, alias in pairs:
        if canonical in found or not alias:
            continue
        start = 0
        while True:
            idx = source.find(alias, start)
            if idx == -1:
                break
            end = idx + len(alias)
            # 跳过已被更长的别名占用的区间
            if not any(idx < b and end > a for a, b in occupied):
                found.append(canonical)
                occupied.append((idx, end))
                break
            start = end
    return found


def detect_inventory(text):
    """判断是不是「我有某啲食材」的说法，返回食材列表；否则返回空列表。"""
    source = _norm(text)
    if not source:
        return []
    if any(_norm(w) in source for w in _NEGATIVE_MARKERS):
        return []
    if not any(_norm(w) in source for w in _INVENTORY_MARKERS):
        return []
    return detect_ingredients(source)


def detect_missing_ingredients(text):
    """识别「我没有／冇某食材」的说法，避免把否定句当成菜名。"""
    source = _norm(text)
    if not source or not any(_norm(w) in source for w in _NEGATIVE_MARKERS):
        return []
    return detect_ingredients(source)


def _recipe_ingredient_text(recipe):
    parts = [recipe.get("name", "")]
    parts.extend(i.get("name", "") for i in recipe.get("ingredients", []))
    parts.extend(recipe.get("tags", []) or [])
    return _norm(" ".join(parts))


# 调味料／点缀：不能只凭「我有盐和油」就推荐整本菜谱
_MINOR_INGREDIENTS = {"油", "盐", "糖", "蒜", "姜", "葱", "橄榄油", "黄油", "咖啡", "茶"}


def match_recipes(available, top_n=3):
    """按手上食材给菜谱打分，返回 [(recipe, matched_count), ...]。

    至少要命中一项「主食材」才算配对；只有调味料（盐、油、糖…）时不作推荐。
    """
    if not available:
        return []
    scored = []
    for recipe in RECIPES:
        haystack = _recipe_ingredient_text(recipe)
        matched = [ing for ing in available if any(
            _norm(alias) in haystack for alias in INGREDIENT_ALIASES[ing]
        )]
        main_matched = [ing for ing in matched if ing not in _MINOR_INGREDIENTS]
        if not main_matched:
            continue
        name = _norm(recipe.get("name", ""))
        # 命中菜名的食材额外加分；菜名越短越像「正主」（猪扒包 > 厚蛋猪扒包）
        name_bonus = sum(1 for ing in main_matched if ing in name)
        score = (len(main_matched) * 10 + len(matched) + name_bonus * 2
                 - len(name) * 0.1
                 + (1 if recipe.get("source") == "standard" else 0))
        scored.append((score, len(main_matched), recipe))
    scored.sort(key=lambda x: (-x[0], -x[1], x[2].get("name", "")))
    # 优先给命中所有食材的做法；不够再退而求其次
    best_coverage = max(item[1] for item in scored) if scored else 0
    pool = [item for item in scored if item[1] >= max(1, best_coverage - 1)]
    return [(item[2], item[1]) for item in pool[:top_n]]


def build_inventory_reply(available, matches, servings=4, unit="人份"):
    """根据识别结果与配对菜式，生成一句亲切的回复。"""
    items = "、".join(available)
    if not matches:
        return (
            f"识别到你手上有：{items}。暂时没有找到完全合适的澳门菜式。"
            "你可以直接说菜名（例如「猪扒包」），或者点顶部「菜谱目录」慢慢挑。"
        )
    recipe, matched = matches[0]
    others = [r["name"] for r, _ in matches[1:]]
    reply = (
        f"你手上有{items}，正好可以做「{recipe['name']}」！"
        f"已按 {servings}{unit} 准备好克数与步骤。"
    )
    if others:
        reply += f" 另外也可以考虑：{'、'.join(others[:2])}。"
    return reply


def build_inventory_guide(available):
    """识别到食材但配不到菜时的引导卡。"""
    items = "、".join(available)
    return (
        f"我识别到你手上有：{items}。可惜菜谱库里暂时没有用这些食材做的菜式。"
        "你可以说具体菜名（例如「猪扒包」），或者点顶部「菜谱目录」按笔画挑选。"
    )


def build_missing_reply(missing):
    """用户说「我没有某食材」时的回复，避免把否定句当成菜名。"""
    items = "、".join(missing)
    return (
        f"你说没有{items}。那我不建议用这些食材去做菜。"
        "可以说一下手头有什么，或者想做的菜名，我再帮你配克数与步骤。"
    )
