# -*- coding: utf-8 -*-
"""食材提问：用户问「呢道菜入面用咩肉／呢个食材系乜」，而不是要点菜。

例如：免治肉碎里面的猪肉是什么
应回答食材资料，而不是把整句话当成菜名端一份配方卡出来。
无 Key 时用标准配方里的食材、备注、提示与小贴士作确定性回答；
有 Key 时 app.py 仍可交给大模型润色，但资料来源固定为配方库。
"""

import re

# 明确的问题说法
_QUESTION_CUES = (
    "是什么", "係乜", "系乜", "乜嘢", "什么", "咩", "为什么", "點解", "点解",
    "怎样", "點樣", "如何", "有冇", "有没有", "可唔可以", "能否", "哪种",
    "邊種", "哪个部位", "边个部位", "用咩", "用乜", "用什麼", "哪個", "邊個",
)

# 食材指向词
_PART_PREFIXES = (
    "里面的", "入面嘅", "入面的", "里面的", "入面", "里面的", "里的", "中的",
    "里面", "入面", "嘅", "的", "用乜嘢", "用乜", "用咩", "用什麼", "用", "关于", "關於",
)
_PART_SUFFIXES = (
    "是什么", "係乜", "系乜", "是什么来的", "乜嘢", "什么", "咩", "呢", "呀", "好",
    "?", "？", "。", "，", ",",
)


def is_ingredient_question(text):
    """判断是不是在问食材／做法细节，而不是点菜。"""
    source = (text or "").strip()
    if not source:
        return False
    if any(cue in source for cue in _QUESTION_CUES):
        return True
    # 「猪扒包里面嘅面包？」这类省略问句
    return source.endswith(("?", "？")) and any(w in source for w in ("里面", "入面", "嘅", "的"))


def extract_topic(text, dish_name, aliases=None):
    """从问题中抽出用户想问的食材／部分。"""
    source = (text or "").strip()
    names = [n for n in [dish_name] + list(aliases or []) if n]
    for name in sorted(names, key=len, reverse=True):
        source = source.replace(name, "")
    # 去掉常见引导语
    for lead in (
        "我想知", "我想知道", "想知", "我想做", "我要做", "我想整", "我想食", "我想吃",
        "请问", "請問", "问下", "問下", "想问", "想問",
    ):
        source = source.replace(lead, "")
    source = source.strip(" ，,。？?")
    for prefix in _PART_PREFIXES:
        if source.startswith(prefix) and len(source) > len(prefix):
            source = source[len(prefix):]
            break
    for suffix in _PART_SUFFIXES:
        while source.endswith(suffix) and len(source) > len(suffix):
            source = source[:-len(suffix)]
    source = source.strip(" ，,。？?嘅的")
    return source


def _topic_aliases(topic):
    """把口语说法映射到食材名关键词。"""
    if not topic:
        return []
    aliases = [topic]
    if "猪肉" in topic or "豬肉" in topic or topic in ("肉", "肉类"):
        aliases += ["猪", "豬", "肉"]
    if "面包" in topic or "麵包" in topic:
        aliases += ["包", "餐包"]
    if "蛋" in topic:
        aliases += ["蛋"]
    return list(dict.fromkeys(aliases))


def _relevance_aliases(topic):
    """用于筛选小贴士／传统做法，避免「肉」这种泛字误命中菜名本身。"""
    if not topic:
        return []
    if "猪肉" in topic or "豬肉" in topic:
        return ["猪绞肉", "豬絞肉", "猪", "豬"]
    if "面包" in topic or "麵包" in topic:
        return ["餐包", "面包", "麵包"]
    return [topic]


def build_dish_answer(recipe, topic):
    """用标准配方资料回答食材问题，返回可直接放进 guide 卡的文字。"""
    dish = recipe.get("name", "这道菜")
    aliases = _topic_aliases(topic)
    ingredients = recipe.get("ingredients", [])

    # 优先找完全命中，再找包含关系
    matched = [ing for ing in ingredients if any(a == ing["name"] for a in aliases)]
    if not matched:
        matched = [ing for ing in ingredients if any(a in ing["name"] for a in aliases)]

    if not matched:
        names = "、".join(i["name"] for i in ingredients[:8])
        return (
            f"「{dish}」入面我搵到嘅食材有：{names}。 "
            f"你问嘅「{topic or '食材'}」我喺标准配方搵唔到呀～ "
            "你可以换个讲法，或者直接问我某一味食材嘅用法 😊"
        )

    lines = []
    for ing in matched[:3]:
        detail = f"{ing['name']} {ing['amount']}{ing['unit']}"
        if ing.get("note"):
            detail += f"（{ing['note']}）"
        lines.append(detail)

    reply = f"「{dish}」入面嘅{topic or lines[0].split()[0]}系：{'；'.join(lines)}。"

    rel_aliases = _relevance_aliases(topic) or aliases
    tips = recipe.get("tips", []) or []
    relevant = [t for t in tips if any(a in t for a in rel_aliases)][:2]
    if relevant:
        reply += " " + " ".join(relevant)

    tradition = (recipe.get("tradition") or "").strip()
    if tradition:
        # 只取真正提到该食材的那一句，避免整段传统介绍盖住答案
        hit = next((s for s in re.split(r"[。！？]", tradition)
                    if any(a in s for a in rel_aliases)), None)
        if hit:
            reply += f" 传统做法上，{hit}。"

    safety = recipe.get("safety") or {}
    allergens = safety.get("allergens") or []
    if any(a in "、".join(allergens) for a in aliases):
        reply += f" ⚠️ 过敏原提示：{('、'.join(allergens[:3]))}，食用前请核对个人过敏史。"

    return reply
