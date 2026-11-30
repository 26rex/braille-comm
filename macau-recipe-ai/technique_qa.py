# -*- coding: utf-8 -*-
"""烹饪技巧问答识别。

「如何增加表面焦糖」「怎样令蛋挞皮更松」这类是「问技巧」，不是「点菜」，
也不是食材清单。若不当拦截，会被 clean_dish_name 当成菜名交给 AI 即时生成，
结果生成一道名为「如何增加表面焦糖」的假菜。此模块负责在聊天入口最前面
识别提问、抽出技巧主题，并从标准配方的 tips/tradition 组织有用回答。
"""
import re

# 提问引导词：出现这些即视为「问做法/问技巧」，而非直接点菜
_QUESTION_CUES = (
    "如何", "怎样", "怎麼", "怎么", "点样", "點樣", "點解", "点解",
    "为什么", "為何", "为何", "有咩办法", "有乜办法", "有咩方法", "有乜方法",
    "可唔可以教", "可以教", "教下", "教我", "点先", "點先", "要點", "要點樣",
)

# 技巧动作词：确认问题聚焦在「操作/手法」而非某道具体菜名
_TECHNIQUE_CUES = (
    "焦糖", "上色", "上色", "脆皮", "脆身", "松化", "鬆化", "酥", "嫩", "滑",
    "入味", "去腥", "去苦", "收汁", "勾芡", "发酵", "發酵", "醒面", "醒麵",
    "打发", "打發", "烤", "焗", "煎", "炸", "蒸", "炖", "燉", "炒", "煮",
    "火候", "温度", "溫度", "时间", "時間", "比例", " substitute", "替代",
    "代替", "保存", "加热", "加熱", "回炉", "回爐", "表面", "Colour", "color",
)

# 这些词出现在句尾时，多数是真正的「点菜」而非问技巧，避免误拦截
_DISH_INTENT_CUES = (
    "我想做", "我想整", "我要做", "我要整", "做个", "整份", "来一份", "来个",
)

# 主题剥离用的首尾杂质
_STRIP_WORDS = (
    "如何", "怎样", "怎麼", "怎么", "点样", "點樣", "请问", "請問", "想知",
    "我想知", "想知道", "教下我", "教下", "教我", "可唔可以", "可以",
    "嘅", "的", "呀", "呢", "吗", "嗎", "？", "?", "。", "！", "!",
)


def is_technique_question(text):
    """判断是否为烹饪技巧/做法提问（而非点菜）。"""
    source = (text or "").strip()
    if not source:
        return False
    # 明确点菜意图优先，不算技巧提问
    if any(cue in source for cue in _DISH_INTENT_CUES):
        return False
    has_question = any(cue in source for cue in _QUESTION_CUES)
    if not has_question:
        return False
    return any(cue.lower() in source.lower() for cue in _TECHNIQUE_CUES)


# 技巧主题归一化：把口语说法对到菜谱 tips 里的实际用词
_TOPIC_SYNONYMS = (
    ("表面焦糖", "焦糖"), ("焦糖", "焦糖"), ("上色", "上色"), ("颜色", "上色"),
    ("脆皮", "酥"), ("酥脆", "酥"), ("松化", "鬆"), ("鬆化", "鬆"),
)


def extract_topic(text):
    """抽出技巧主题，例如「如何增加表面焦糖」->「表面焦糖」。"""
    source = (text or "").strip()
    for word in sorted(_QUESTION_CUES, key=len, reverse=True):
        if source.startswith(word):
            source = source[len(word):]
            break
    # 去掉「增加/添加/令/使/点先」等操作动词，留下核心名词
    for verb in ("如何增加", "增加", "添加", "加深", "令", "使", "点先", "點先", "怎样", "如何"):
        if source.startswith(verb) and len(source) > len(verb):
            source = source[len(verb):]
            break
    for word in _STRIP_WORDS:
        source = source.replace(word, "")
    return source.strip() or "做法"


# 过于通用的片段，单独出现会误匹配（例如「表面金黄」「表面撒面包糠」）
_GENERIC_GRAMS = {"表面", "颜色", "做法", "增加", "添加", "怎样", "如何", "可以", "比较"}


def _topic_keywords(topic):
    """把主题转成一组用于匹配的相关关键词（含同义词）。"""
    keys = {topic}
    normalized_hits = set()
    for synonym, normalized in _TOPIC_SYNONYMS:
        if synonym in topic or topic in synonym:
            keys.add(normalized)
            normalized_hits.add(normalized)
    # 命中精准同义词时不再加入泛化片段，避免「表面」等词误匹配
    if not normalized_hits:
        keys |= {g for g in (topic[i:i + 2] for i in range(len(topic) - 1))
                 if g not in _GENERIC_GRAMS}
    return [k for k in keys if len(k) >= 2]


def _find_relevant_tips(topic, recipes):
    """从菜谱库的 tips / tradition 找出与主题相关的句子。"""
    keywords = _topic_keywords(topic)
    hits = []
    for recipe in recipes:
        for tip in (recipe.get("tips") or []):
            if any(k in tip for k in keywords):
                hits.append((recipe["name"], tip.strip()))
    # 去重，最多 3 条
    seen = set()
    result = []
    for name, tip in hits:
        if tip in seen:
            continue
        seen.add(tip)
        result.append((name, tip))
        if len(result) >= 3:
            break
    return result


def build_technique_answer(text, recipes):
    """根据主题组织一段回答；无库内资料时给出通用而诚实的说明。"""
    topic = extract_topic(text)
    tips = _find_relevant_tips(topic, recipes)
    lines = [f"关于「{topic}」，可以参考以下做法："]
    if tips:
        for name, tip in tips:
            lines.append(f"- {tip}（出自「{name}」）")
        lines.append("以上为澳门菜谱库收录的传统技巧，按菜式不同可灵活调整。")
    else:
        lines.append("- 这类技巧需视乎菜式与食材而定，建议先说明想做的具体菜式，我会给出对应步骤与火候。")
    lines.append("想整某道菜，直接输入菜名或编号（MC-xxxx），我就给你完整克数和步骤。")
    return "\n".join(lines)
