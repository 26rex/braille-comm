# -*- coding: utf-8 -*-
"""「推荐一道澳门传统菜」意图识别与选菜。

用户有时不会点名某道菜，而是说：
    我想要一份澳门的传统菜式
    你给我推荐一下厨房新手可以做的澳门传统菜
    有什么简单的澳门特色小食？
这类说法应由标准菜谱库挑一道真菜，再把完整配方卡端上去；
不能把整句话当成菜名交给「库外菜 AI 生成」分支。
"""

import hashlib
import random
import re

from recipes import RECIPES

# 明确表达「帮我拣／推荐」的说法
_RECOMMEND_CUES = (
    "推荐", "推薦", "介绍", "介紹", "有咩", "有什么", "有乜", "边道", "哪道",
    "边个菜", "哪个菜", "想食", "想吃", "想试", "想試", "想要", "畀我", "给我",
    "帮我揾", "幫我搵", "帮我找", "揾道", "找道", "选一道", "揀一道",
    "随便", "隨便", "来一份", "来个", "来道", "整道", "想整", "想煮", "想弄",
)

# 限定「澳门传统／本地特色」等范围
_TRADITION_CUES = (
    "澳门", "澳門", "传统", "傳統", "地道", "本地", "特色", "经典", "經典",
    "小食", "小吃",
)

# 即使没说「澳门传统」，只要是在讲想吃什么、想要什么口味，都算推荐意图
_GENERIC_FOOD_CUES = (
    "简单", "簡單", "容易", "快手", "清淡", "少油", "唔油", "甜", "辣", "酸",
    "啲", "一些", "一点", "一啲", "嘢食", "食物", "餸", "菜式", "菜", "美食",
)

# 新手／快手偏好
_BEGINNER_CUES = (
    "新手", "简单", "簡單", "容易", "唔难", "唔難", "快手", "快速",
    "半小时", "半小時", "30分钟", "30分鐘", "20分钟", "20分鐘", "唔复杂", "唔複雜",
)

# 类别偏好：关键词 -> 在菜名 / 分类 / 标签里查找的线索
_CATEGORY_CUES = (
    (("甜品", "甜点", "甜點", "甜食", "糖水", "甜"), ("甜品", "甜点", "甜點", "糕点", "布甸", "糖水")),
    (("面", "麵", "面条", "麵條", "粉面"), ("面食", "面", "麵", "云吞")),
    (("粥", "congee"), ("粥",)),
    (("饭", "飯", "焗饭"), ("饭", "飯", "焗饭")),
    (("海鲜", "海鮮", "鱼", "魚", "虾", "蝦", "蟹"), ("海鲜", "鱼", "魚", "虾", "蝦", "蟹")),
    (("小食", "小吃", "街頭", "街头"), ("小吃", "小食", "街头", "街頭")),
    (("茶餐厅", "茶餐廳", "早餐"), ("茶餐厅", "茶餐廳", "早餐")),
    (("手信", "伴手礼", "伴手禮"), ("手信", "伴手礼", "伴手禮")),
)


_CLASSIC_TAGS = (
    "澳门名片", "土生葡菜", "经典", "茶餐厅", "葡式", "街头", "怀旧", "澳门特色",
)


def _has(text, cues):
    return any(word in text for word in cues)


def _classic_score(recipe):
    text = recipe.get("name", "") + recipe.get("category", "") + " ".join(recipe.get("tags", []))
    return sum(1 for tag in _CLASSIC_TAGS if tag in text)


def detect_recommendation(text):
    """返回偏好字典；不是「推荐菜式」说法则返回 None。"""
    source = (text or "").strip()
    if not source or not _has(source, _RECOMMEND_CUES):
        return None
    if not (_has(source, _TRADITION_CUES) or _has(source, _GENERIC_FOOD_CUES)):
        return None
    beginner = _has(source, _BEGINNER_CUES)
    categories = []
    label = ""
    for cues, hints in _CATEGORY_CUES:
        if _has(source, cues):
            categories.extend(hints)
            if not label:
                label = next((c for c in cues if c in source), "")
    return {
        "beginner": beginner,
        "categories": list(dict.fromkeys(categories)),
        "label": label,
        "traditional": _has(source, _TRADITION_CUES),
    }


def pick_recommendation(text, prefs):
    """按偏好从标准菜谱库挑一道；同一句话结果稳定可复现。"""
    pool = [r for r in RECIPES if r.get("source") == "standard" and r.get("name")]
    if not pool:
        pool = [r for r in RECIPES if r.get("name")]

    hints = prefs.get("categories") or []
    if hints:
        narrowed = [r for r in pool if any(
            hint in (r.get("name", "") + r.get("category", "") + " ".join(r.get("tags", [])))
            for hint in hints
        )]
        if narrowed:
            pool = narrowed

    if prefs.get("beginner"):
        easy = [r for r in pool if r.get("difficulty") == "简单"]
        if easy:
            pool = easy
        else:
            medium = [r for r in pool if r.get("difficulty") == "适中"]
            if medium:
                pool = medium

    # 同条件下按「经典程度」加权，优先推荐有代表性的菜，又不会每次都同一道
    seed = hashlib.md5((text or "").encode("utf-8")).hexdigest()
    rng = random.Random(seed)
    weights = [_classic_score(r) + 1 for r in pool]
    return rng.choices(pool, weights=weights, k=1)[0]


def build_recommend_reply(recipe, servings, prefs):
    """生成推荐语；不把用户原话当成菜名。"""
    name = recipe["name"]
    unit = recipe.get("serving_unit", "人份")
    if prefs.get("beginner"):
        lead = "做法简单，厨房新手也能上手"
    elif prefs.get("categories"):
        lead = "正好符合你想吃的口味"
    else:
        lead = "是澳门菜谱库里很有代表性的一道"

    if prefs.get("traditional"):
        opener = "想试澳门传统菜？"
    elif prefs.get("beginner"):
        opener = "想找简单一点的菜？"
    elif prefs.get("categories"):
        opener = "想找合口味的菜？"
    else:
        opener = "想找一道菜？"
    return (
        f"{opener}我帮你挑了「{name}」——{lead}。"
        f"已按 {servings}{unit} 准备好克数与步骤，下厨前记得看安全提醒。"
    )
