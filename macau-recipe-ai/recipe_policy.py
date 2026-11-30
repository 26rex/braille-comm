# -*- coding: utf-8 -*-
"""食谱输出统一政策（后处理管道，于繁体转换之前执行）。

针对所有 type == "recipe" 的响应，集中套用五项规范：
  1. 特殊人群少盐少糖调整（识别、减量比例、替代方案、替换原因）
  2. 文字错误修正、计量单位统一、全程规范书面语
  3. 安全提醒严格精简：仅保留过敏原与特殊人群禁忌
  4. 依烹饪步骤推断「所需厨具」
  5. 统一字形（由 i18n 输出层转港澳繁体）

设计原则：不修改 218 道数据档；目录内菜／目录外菜／AI 生成／无 Key 兜底
一律在输出层生效，避免逐档改动造成编号与笔画排序失准。
"""
import re

# ---------------------------------------------------------------- 1. 特殊人群
DIET_RULES = (
    # 高血压／限钠：涵盖繁简、粤语口语与「偏高／人士／患者」等完整描述。
    (("高血壓", "高血压", "血壓高", "血压高", "血压偏高", "血壓偏高",
      "高血压人士", "高血压患者", "高血壓人士", "高血壓患者",
      "低鈉", "低钠", "低盐", "低鹽", "少鹽", "少盐", "小盐", "小鹽",
      "減鹽", "减盐", "控盐", "控鹽", "限盐", "限鹽", "限钠", "限鈉",
      "少放盐", "少放鹽", "别太咸", "別太鹹", "不要太咸", "不要太鹹",
      "唔好咁咸", "唔好咁鹹", "少啲盐", "少啲鹽", "落少啲盐", "落少啲鹽",
      "盐落少啲", "鹽落少啲", "少少盐", "少少鹽", "淡啲", "淡一点", "淡一點",
      "清淡一点", "清淡一點",
      "血压过高", "血壓過高", "肾功能不好", "腎功能不好", "肾不好", "腎不好",
      "清淡", "腎病", "肾病", "腎臟", "肾脏", "洗腎", "洗肾"), ("低鈉",)),
    # 糖尿病／限糖：同样收齐「小糖／血糖高／唔好咁甜」等讲法。
    (("糖尿病", "糖尿病人士", "糖尿病患者", "高血糖", "血糖", "血糖高", "血糖偏高",
      "少糖", "減糖", "减糖", "無糖", "无糖", "低糖", "控糖", "戒糖",
      "少甜", "減甜", "减甜", "無甜", "无甜", "低甜", "小糖",
      "不太甜", "唔太甜", "少甜的", "少甜版", "别太甜", "別太甜",
      "别放糖", "別放糖", "少放糖", "不要太甜", "唔好咁甜",
      "少啲糖", "落少啲糖", "糖落少啲", "少少糖", "唔落糖", "唔加糖",
      "不加糖", "无添加糖", "無添加糖", "血糖过高", "血糖過高"), ("低糖",)),
    # 三高：同时限钠与限糖。
    (("三高", "高血脂", "血脂高", "高胆固醇", "高膽固醇", "胆固醇高", "膽固醇高",
      "胆固醇过高", "膽固醇過高"), ("低鈉", "低糖")),
    (("銀髮族", "银发族", "銀髮", "银发", "樂齡", "乐龄", "長者", "长者",
      "長輩", "长辈", "老人", "老年"), ("低鈉", "低糖", "銀髮")),
    (("痛風", "痛风", "尿酸", "尿酸高", "痛风人士"), ("低嘌呤",)),
    (("孕婦", "孕妇", "懷孕", "怀孕", "哺乳期"), ("孕產",)),
    # 组合讲法：整句只有这些词时也必须视为调整语，绝不可当成菜名。
    (("小盐小糖", "小鹽小糖", "低盐低糖", "低鹽低糖", "无盐无糖", "無鹽無糖",
      "控盐控糖", "控鹽控糖", "少盐少糖", "少鹽少糖"), ("低鈉", "低糖")),
)

_LOW_SODIUM = ("食盐", "食鹽", "盐", "鹽", "生抽", "老抽", "酱油", "醬油",
               "蚝油", "蠔油", "味精", "鸡粉", "雞粉", "豆瓣酱", "豆瓣醬",
               "腐乳", "豆豉", "咸", "鹹", "腊", "臘", "火腿", "香肠", "香腸",
               "马介休", "馬介休")
_REFINED_SUGAR = ("砂糖", "白糖", "冰糖", "糖粉", "红糖", "紅糖", "黑糖",
                  "蜂蜜", "糖浆", "糖漿", "炼乳", "煉乳", "麦芽糖", "麥芽糖",
                  "糖霜", "焦糖", "朱古力", "巧克力")

_SUBSTITUTES = {
    "低鈉": "以葱、姜、蒜、洋葱、柠檬汁、香草及白胡椒提味，替代部分食盐与酱油；"
            "选用低钠酱油，并以香菇、番茄的天然鲜味替代味精。",
    "低糖": "以赤藓糖醇、甜菊糖等代糖，或香蕉泥、苹果泥、南瓜泥等天然食材甜味"
            "替代精制糖；烘焙类可借肉桂、香草荚强化甜感。",
}
_DIET_SUMMARY = {
    "低鈉": "高血压、肾脏病及需控制钠摄取者",
    "低糖": "糖尿病、高血糖及需控制精制糖者",
    "銀髮": "银发族",
    "低嘌呤": "痛风及高尿酸者",
    "孕產": "孕妇及哺乳期",
}
_DIET_WARN = {
    "低鈉": "特殊人群：高血压、肾脏病及需限钠者，应避免额外添加食盐或高钠调味料。",
    "低糖": "特殊人群：糖尿病及高血糖者，应控制份量并避免额外添加精制糖。",
    "低嘌呤": "特殊人群：痛风及高尿酸者，应留意内脏、海鲜与浓汤的嘌呤含量。",
    "孕產": "特殊人群：孕妇及哺乳期应避免生食、未全熟蛋肉及未经巴氏杀菌的乳制品。",
}


def detect_diet(user_text):
    """从用户原话识别特殊人群／主动减量需求，返回去重后的标签。"""
    text = str(user_text or "")
    tags = []
    for keywords, hits in DIET_RULES:
        if any(k in text for k in keywords):
            for tag in hits:
                if tag not in tags:
                    tags.append(tag)
    return tags


# ---------------------------------------------------------------- 1a. 过敏／忌口识别
_ALLERGEN_CUES = (
    ("乳制品", ("乳制品", "乳製品", "奶类", "奶類", "牛奶", "淡奶", "奶油", "芝士",
              "乳酪", "乳糖不耐", "乳糖", "奶")),
    ("花生", ("花生",)),
    ("坚果", ("坚果", "堅果", "果仁", "杏仁", "核桃", "腰果")),
    ("甲壳类", ("甲壳", "甲殼", "虾", "蝦", "蟹", "虾蛄", "蝦蛄")),
    ("贝类", ("贝类", "貝類", "蚬", "蜆", "蚝", "蠔", "扇贝", "扇貝")),
    ("鱼类", ("鱼类", "魚類", "鱼", "魚")),
    ("蛋", ("蛋类", "蛋類", "鸡蛋", "雞蛋", "蛋白", "蛋黄", "蛋黃", "蛋")),
    ("小麦", ("小麦", "小麥", "麸质", "麩質", "面粉", "麵粉")),
    ("大豆", ("大豆", "豆类", "豆類", "豆腐", "生抽", "酱油", "醬油")),
    ("芝麻", ("芝麻",)),
    ("猪肉", ("猪肉", "豬肉", "猪", "豬")),
    ("牛肉", ("牛肉",)),
    ("酒精", ("酒精", "酒")),
    ("海鲜", ("海鲜", "海鮮")),
)
_ALLERGY_CONSTRAINT = (
    "过敏", "過敏", "不耐", "忌口", "禁忌", "唔食", "不吃", "避免",
    "避開", "避开", "不能吃", "禁食",
)


def allergen_matches(name, labels):
    """食材／过敏原标示文字是否命中用户提到的任一过敏类别。"""
    text = str(name or "")
    for label in labels or ():
        cues = dict(_ALLERGEN_CUES).get(label, ())
        if label in text or any(cue in text for cue in cues):
            return True
    return False


def detect_allergens(text):
    """从用户原话识别过敏／忌口类别，返回去重后的标签。"""
    source = str(text or "")
    if not source:
        return []
    constraint = any(k in source for k in _ALLERGY_CONSTRAINT)
    found = []
    for label, cues in _ALLERGEN_CUES:
        for cue in cues:
            if cue not in source:
                continue
            # 单字（蛋／鱼／虾／猪等）只在明确的短忌口句中才采信，
            # 避免「葡式蛋挞」这类菜名里的「蛋」被误当成过敏原。
            if len(cue) == 1 and not (constraint and len(source) <= 16):
                continue
            if label not in found:
                found.append(label)
            break
    return found


# ---------------------------------------------------------------- 1b. 上下文承接
# 用户只讲「少盐少糖」「少甜啲」「唔太甜」等调整语、没有点名菜式时，
# 这类短句必须接住上一道菜的上下文，绝不能当成一道新菜交给 AI 生成。
_FOLLOWUP_EXTRA_MODIFIERS = (
    "少油", "减油", "減油", "无油", "無油", "少辣", "减辣", "減辣",
    "不辣", "唔辣", "少炸", "少煎", "低脂", "低卡", "轻食", "輕食",
    # 过敏／忌口：单独讲这些时同样要承接上一道菜，不能当成菜名
    "过敏", "過敏", "不耐", "忌口", "禁忌", "素食", "清真",
    "唔食", "不吃", "避免", "避開", "避开", "不能吃", "禁食",
    "唔食得", "吃不得", "食唔到", "食唔得", "唔食到", "忌",
    # 类别后缀要先剥掉：「甲壳类过敏」「蛋奶过敏」不能剩下「类／奶」被当成菜名
    "甲壳类", "甲殼類", "甲壳類", "贝类", "貝類", "鱼类", "魚類",
    "蛋奶", "奶类", "奶類", "乳制品", "乳製品",
)
_FOLLOWUP_FILLER = (
    "我", "對", "对", "有", "帮我", "幫我", "给我", "給我", "畀我", "请", "請", "想食", "想吃",
    "要", "想", "整", "做", "改下", "改一下", "改", "一下", "一啲",
    "一些", "少少", "版本", "版", "啲", "嘅", "的", "啦", "啊", "呢",
    "啰", "咯", "嘛", "呀", "这个", "這個", "嗰個", "呢個", "可唔可以",
    "可以吗", "可以嗎", "可否", "谢谢", "謝謝", "唔该", "唔該", "同埋",
    "同", "和", "以及", "并", "並", "再", "都", "又", "，", ",", "。",
    ".", "！", "!", "？", "?", "～", "~", " ", "　",
    # 健康人群描述里的身份／句式后缀，剥掉后才会露出真正的调整语
    "人士", "患者", "病人", "人群", "体质", "體質", "者", "一点", "一點",
    "饮食", "飲食", "食品", "可以吃吗", "可以吃嗎", "可以食吗", "可以食嗎",
)


def _build_followup_words():
    words = []
    for keywords, _ in DIET_RULES:
        words.extend(keywords)
    words.extend(_DIET_SUMMARY.keys())
    words.extend(_FOLLOWUP_EXTRA_MODIFIERS)
    for _, cues in _ALLERGEN_CUES:
        words.extend(cues)
    return sorted(set(words), key=len, reverse=True)


_FOLLOWUP_MODIFIERS = _build_followup_words()
_FOLLOWUP_FILLERS = sorted(set(_FOLLOWUP_FILLER), key=len, reverse=True)


def is_context_followup(text):
    """整句只有饮食调整语（少盐／少糖／少甜等）、没有点名菜式时返回 True。

    典型误判：用户接着上一道蛋挞说「少盐少糖」，旧逻辑把它当成菜名，
    生成一道虚构的「少盐少糖」菜式。这里先认出来，交给上层承接上下文。
    """
    source = str(text or "").strip()
    if not source:
        return False
    if not any(word in source for word in _FOLLOWUP_MODIFIERS):
        return False
    rest = source
    for word in _FOLLOWUP_MODIFIERS + _FOLLOWUP_FILLERS:
        rest = rest.replace(word, "")
    # 剩下的若只剩标点／空白，说明原话没有提供任何菜名线索
    return not re.sub(r"[\s，,。.！!？?～~、；;：:]+", "", rest)


def adjust_seasoning(recipe, diet):
    """按人群调降高钠调味料与精制糖用量，回传结构化调整说明。

    只改调味料，主料、粉类与总份量维持不变；每处调整在食材备注写明
    减量比例与替换原因，符合「在调整处简要说明」的要求。
    """
    if not diet:
        return None
    low_sodium = "低鈉" in diet
    low_sugar = "低糖" in diet
    gentle = "銀髮" in diet
    reductions = []
    for ing in (recipe.get("ingredients") or []):
        if not isinstance(ing, dict):
            continue
        name = str(ing.get("name") or "")
        amount = ing.get("amount")
        if not isinstance(amount, (int, float)) or isinstance(amount, bool):
            continue
        ratio, reason = 0, ""
        is_salt = any(k in name for k in ("食盐", "食鹽", "盐", "鹽"))
        if low_sodium and any(k in name for k in _LOW_SODIUM):
            ratio = 0.3 if gentle else (0.4 if is_salt else 0.3)
            reason = "高血压／肾脏病人群须控制钠摄取"
        elif low_sugar and any(k in name for k in _REFINED_SUGAR):
            ratio = 0.3 if gentle else 0.5
            reason = "糖尿病／高血糖人群须控制精制糖"
        if not ratio:
            continue
        original = amount
        new_amount = round(float(amount) * (1 - ratio), 1)
        if new_amount == int(new_amount):
            new_amount = int(new_amount)
        ing["amount"] = new_amount
        unit = str(ing.get("unit") or "克")
        note = str(ing.get("note") or "").strip()
        ing["note"] = (note + "；" if note else "") + (
            f"已调降 {int(ratio * 100)}%（原 {original} {unit}）；{reason}"
        )
        reductions.append({
            "item": name,
            "original": f"{original} {unit}",
            "adjusted": f"{new_amount} {unit}",
            "ratio": f"调降 {int(ratio * 100)}%",
            "reason": reason,
        })
    if not (low_sodium or low_sugar or reductions):
        return None
    detected_cn = "、".join(_DIET_SUMMARY.get(t, t) for t in diet)
    return {
        "detected": list(diet),
        "summary": f"已依「{detected_cn}」的饮食原则调整调味。",
        "reductions": reductions,
        "substitutes": [_SUBSTITUTES[t] for t in ("低鈉", "低糖") if t in diet],
        "note": "调整仅涉及调味料与精制糖，主料、粉类及总份量维持不变。",
    }


# ---------------------------------------------------------------- 2. 所需厨具
_BASE_TOOLS = ["料理秤", "量匙", "量杯", "刀具", "砧板", "搅拌盆"]
_TOOL_RULES = (
    (("烤", "焗", "烘", "烤箱", "焗爐", "焗炉"), ["烤箱", "烤盘", "隔热手套"]),
    (("蒸",), ["蒸锅", "蒸架"]),
    (("炸", "油锅", "油鍋", "油温", "油溫"), ["深锅", "捞勺", "油温计"]),
    (("煎", "炒", "爆香", "翻面"), ["平底不沾锅", "锅铲", "炉灶"]),
    (("熬", "炖", "燉", "煲", "焖", "燜", "汤锅", "湯鍋"), ["汤锅", "汤勺"]),
    (("打发", "打發", "发泡", "發泡", "打至"), ["打蛋器／电动搅拌器"]),
    (("过筛", "過篩", "筛入", "篩入"), ["筛网"]),
    (("擀", "压模", "壓模", "饼模", "餅模"), ["擀面棍", "饼模"]),
    (("冷藏", "冷冻", "冷凍", "冰箱", "雪柜", "雪櫃"), ["冰箱", "保鲜膜"]),
    (("搅碎", "攪碎", "打碎", "研磨", "调理机", "調理機", "打成泥"), ["食物调理机"]),
    (("搅拌", "攪拌", "拌匀", "拌勻", "搓匀", "搓勻", "混合"), ["硅胶刮刀"]),
    (("微波",), ["微波炉"]),
    (("榨汁", "柠檬汁", "檸檬汁"), ["榨汁器"]),
    (("量取", "称量", "稱量"), ["量匙", "量杯"]),
)


def _collect_step_text(payload):
    parts = [str(x) for x in (payload.get("steps") or [])]
    for sec in (payload.get("sections") or []):
        if not isinstance(sec, dict):
            continue
        parts.append(str(sec.get("label") or ""))
        parts.append(str(sec.get("note") or ""))
        parts += [str(x) for x in (sec.get("steps") or [])]
    parts += [str(x) for x in (payload.get("tips") or [])]
    recipe = payload.get("recipe") or {}
    parts.append(str(recipe.get("name") or ""))
    parts += [str(x) for x in (recipe.get("steps") or [])]
    return " ".join(parts)


def infer_tools(payload):
    """依步骤关键词推断全套厨具，基础工具＋条件工具，去重保序。"""
    text = _collect_step_text(payload)
    tools = list(_BASE_TOOLS)
    for keywords, adds in _TOOL_RULES:
        if any(k in text for k in keywords):
            for t in adds:
                if t not in tools:
                    tools.append(t)
    return tools[:12]


# ---------------------------------------------------------------- 3. 安全提醒
_GENERIC_KW = (
    "防烫", "防燙", "烫伤", "燙傷", "烫口", "燙口", "趁热", "趁熱", "趁热享用",
    "生熟分开", "生熟分開", "彻底煮熟", "徹底煮熟", "新鲜度", "新鮮度", "变质", "變質",
    "油锅", "油鍋", "蒸汽", "蒸氣", "隔热手套", "隔熱手套", "火烛", "火燭",
    "切菜", "刀具安全", "砧板", "熟度", "溅油", "濺油", "室温", "室溫",
    "细菌", "細菌", "血水", "中心熟透", "中心温度", "中心溫度", "小心", "留意",
    "注意安全", "端锅", "端鍋", "盛装", "盛裝", "勿让儿童", "勿讓兒童",
    "砧板与刀具", "砧板與刀具", "厨房", "廚房", "通风", "通風",
)
_PEOPLE_KW = (
    "高血压", "高血壓", "糖尿病", "高血糖", "血糖", "痛风", "痛風", "尿酸",
    "孕妇", "孕婦", "肾病", "腎病", "腎臟", "肾脏", "慢性病", "三高",
    "长者", "長者", "长辈", "長輩", "儿童", "兒童", "免疫", "乳糖不耐",
    "银发", "銀髮", "不宜", "禁食", "忌食", "慎食", "避免", "酌量", "适量", "適量",
    "控制份量", "减量", "減量", "低钠", "低鈉", "钠含量", "鈉含量",
)
_ALLERGEN_KW = (
    "过敏", "過敏", "过敏原", "過敏原", "过敏史", "過敏史", "花生", "坚果", "堅果",
    "甲壳", "甲殼", "麸质", "麩質", "乳制品", "乳製品", "蛋类", "蛋類",
    "海鲜", "海鮮", "大豆", "小麦", "小麥", "鱼类", "魚類", "椰子", "乳糖",
)


# 仅当分句同时含「人群／疾病」与「禁忌语义」时才保留，
# 避免把「儿童留意碎骨」这类常识性提醒误当作特殊人群禁忌。
_TABOO_KW = (
    "不宜", "禁食", "忌食", "避免", "慎食", "酌量", "适量", "適量",
    "控制", "减量", "減量", "限制", "高血压", "高血壓", "糖尿病",
    "高血糖", "血糖", "痛风", "痛風", "尿酸", "肾病", "腎病", "腎臟", "肾脏",
    "孕妇", "孕婦", "三高", "慢性病", "免疫", "乳糖不耐", "钠", "鈉",
    "胆固醇", "膽固醇", "嘌呤", "过敏", "過敏",
)


def _clauses(text):
    return [c.strip() for c in re.split(r"[；;。]+", str(text or "")) if c.strip()]


def _people_clauses(text):
    """只保留与特殊人群禁忌相关的分句，剔除熟度／防烫／碎骨等常识内容。"""
    keep = []
    for clause in _clauses(text):
        has_people = any(k in clause for k in _PEOPLE_KW)
        has_taboo = any(k in clause for k in _TABOO_KW)
        if has_people and has_taboo:
            keep.append(clause)
    return "；".join(keep)


def _is_generic(tip):
    return any(k in tip for k in _GENERIC_KW)


# AI 自行生成的过敏原／特殊人群警语一律丢弃，由本模块统一重建，
# 避免出现「同一类警语讲两次」的冗余内容；制作技巧类提示不在其中。
_POLICY_TIP_KW = (
    "過敏者", "过敏者", "禁食", "不宜食用", "過敏史", "过敏史",
    "對相關食材過敏", "对相关食材过敏", "宜酌量", "須控制份量",
    "应控制份量", "應控制份量", "控制份量", "宜適量",
)


def rebuild_tips(payload, recipe, diet):
    """删除全部一般常识提醒，仅补回过敏原与特殊人群禁忌两类警语。"""
    kept = []
    for tip in (payload.get("tips") or []):
        text = str(tip).strip()
        if not text or _is_generic(text):
            continue
        if any(k in text for k in _POLICY_TIP_KW):
            continue
        # 原有警语一律丢弃，由本模块统一重建，避免重复与不规范写法
        if text.startswith(("⚠️ 安全提醒", "安全提示：", "安全提醒",
                            "过敏原：", "過敏原：", "特殊人群：", "特殊人羣：")):
            continue
        if text not in kept:
            kept.append(text)

    safety = recipe.get("safety") or {}
    allergens = _clean_allergens(safety.get("allergens"))
    if allergens:
        line = "过敏原：" + "、".join(allergens[:6]) + "；相关过敏者应避免食用。"
    else:
        line = "过敏原：请依个人过敏史核对食材（蛋、乳制品、麸质、坚果、甲壳类等）。"
    if line not in kept:
        kept.append(line)

    # 特殊人群禁忌合并为一条，避免同一警语重复出现
    people_parts = []
    p = _people_clauses(safety.get("people") or "")
    if p:
        people_parts.append(p)
    warns = [_DIET_WARN[t] for t in diet if t in _DIET_WARN]
    people_parts += [w.replace("特殊人群：", "").rstrip("。") for w in warns]
    if people_parts:
        line2 = "特殊人群：" + "；".join(people_parts) + "。"
        if line2 not in kept:
            kept.append(line2)
    return kept[:10]


_ALLERGEN_NOISE = (
    "请先确认", "請先確認", "自行核对", "自行核對", "首次尝试", "首次嘗試",
    "请依", "請依", "建议先咨询", "建議先諮詢", "可能含", "或含",
)
_ALLERGEN_PREFIX = re.compile(r"^(常见过敏原|常見過敏原|过敏原|過敏原)\s*[：:]\s*")


def _clean_allergens(items):
    """去除「常见过敏原：」前缀与说明性句子，只留真正的过敏原名称。

    不含括号且以顿号串连的长项会拆成独立标签；含括号者（如
    「乳制品（淡奶油、牛奶）」）保持完整，避免拆散括注内容。
    """
    out = []
    for raw in items or []:
        s = _ALLERGEN_PREFIX.sub("", str(raw).strip()).strip()
        if not s or any(n in s for n in _ALLERGEN_NOISE):
            continue
        parts = re.split(r"[、，,；;]", s) if ("（" not in s and "(" not in s) else [s]
        for part in parts:
            p = part.strip()
            if p and p not in out:
                out.append(p)
    return out[:8]


def slim_safety(safety, diet):
    """安全资料只留过敏原与特殊人群，移除食材熟度／火候器具／说明栏。"""
    return {
        "allergens": _clean_allergens(safety.get("allergens")),
        "people": _people_clauses(safety.get("people") or ""),
    }


# ---------------------------------------------------------------- 4. 文稿规范化
# 依长度降序；替换目标统一用简体，最后由 i18n 输出层转港澳繁体。
_WRITTEN_RULES = [
    # 数字区间先转成书面语「至」，避免后续移除语气波浪号时把「9～15」压成「915」
    (r"(\d)\s*[～~]\s*(\d)", r"\1至\2"),
    # 「唔同」须先整体替换，否则「同」被改为「与」会出现「唔与」
    (r"唔同", "不同"),
    (r"唔使[緊紧][張张]|唔使緊張|唔使紧张", "无须顾虑"),
    (r"唔該|唔该", "谢谢"),
    (r"唔使客氣|唔使客气", "不必客气"),
    (r"唔好意思", "抱歉"),
    (r"唔[係系]澳門|唔[係系]澳门", "并非澳门"),
    (r"唔[係系]", "并非"),
    (r"唔[使洗]", "无须"),
    (r"唔[會会]", "不会"),
    (r"唔好", "不宜"),
    (r"唔得", "不可"),
    (r"唔知", "若不清楚"),
    (r"唔喺|唔在", "不在"),
    (r"唔就咁", "不会径自"),
    (r"啱啱", "刚刚"),
    (r"啱", "合适"),
    (r"畀你", "提供"),
    (r"[畀俾]", "给"),
    (r"噉[樣样]|咁[樣样]|噉|咁", "如此"),
    (r"呢道菜|呢道", "这道菜"),
    (r"呢[個个]", "这个"),
    (r"呢[啲些]", "这些"),
    (r"呢度|呢處|呢处", "此处"),
    (r"嗰[啲些]|嗰些", "那些"),
    (r"嗰", "该"),
    (r"有咩", "有哪些"),
    (r"乜[嘢野]|乜", "什么"),
    (r"咩", "什么"),
    (r"啲", "些"),
    (r"嘅", "的"),
    (r"喺", "在"),
    (r"幾多|几多", "多少"),
    (r"點解|点解", "为何"),
    (r"邊度|边度", "何处"),
    (r"[邊边][個个]", "哪一位"),
    (r"好嘞|好勒", ""),
    (r"食譜來啦|食谱来啦", "食谱如下"),
    (r"羣", "群"),
    (r"落廚|落厨", "下厨"),
    (r"瞓", "睡"),
    (r"[啦囉喎噃吓喔哦唄嘿]", ""),
    (r"呢(?=[，。！？；\s]|$)", ""),
    (r"[～~]+", ""),
    (r"[😊👇👉👍🎉❤✨😄😉🙂👐]+", ""),
    (r"！{2,}", "！"),
    (r"[，,]{2,}", "，"),
    (r"[。]{2,}", "。"),
    (r"[；;]{2,}", "；"),
    (r"(?<=\d)\s*kg\b", " 公斤"),
    (r"(?<=\d)\s*ml\b", " 毫升"),
    (r"(?<=\d)\s*g\b", " 克"),
    (r"(?<=\d)\s*cm\b", " 厘米"),
    (r"公克", "克"),
    (r"\bcc\b", "毫升"),
    (r"大匙|tbsp|湯匙|汤匙", "汤匙"),
    (r"小匙|tsp", "茶匙"),
    # 兜底：源头文案已改为书面语，此处仅拦截 AI 偶发的粤语用字（长词优先）
    (r"端上嚟|送上嚟", "提供"),
    (r"慢慢揀", "浏览"),
    (r"幫你|幫您", "为您"),
    (r"揀", "选"),
    (r"咗", "了"),
    (r"佢哋", "其"),
    (r"佢", "其"),
    (r"按返", "依循"),
    (r"入面", "之内"),
    (r"嚟", "来"),
    (r"[ \t]{2,}", " "),
]
_COMPILED_RULES = [(re.compile(p), r) for p, r in _WRITTEN_RULES]

# 「同」作连词偏口语，改为书面语「与」；先保护含「同」的既定词汇，避免误伤。
_SAME_PROTECT = (
    "同时", "同時", "同意", "同学", "同學", "同事", "同类", "同類", "同样", "同樣",
    "同步", "同居", "同年", "同化", "同等", "同乡", "同鄉", "同行", "同志", "同伴",
    "一同", "共同", "相同", "不同", "认同", "認同", "合同", "连同", "連同", "如同",
    "随同", "隨同", "协同", "協同", "混同", "同款", "同级", "同級", "同名", "同日",
    "同锅", "同鍋", "同盘", "同盤", "同碗", "同时间", "同時間", "同方向", "同住",
    "同食", "同用", "同放", "同煮", "同炒", "同拌", "同入", "同加", "同置", "同享",
    "同辈", "同輩", "同宗", "同源", "同味", "同色", "同款",
    "同一", "同上", "同份", "同量",
)
_SAME_MARK = "\x00SAME{}\x00"


def _normalize_same(text):
    for i, word in enumerate(_SAME_PROTECT):
        text = text.replace(word, _SAME_MARK.format(i))
    text = text.replace("同", "与")
    for i, word in enumerate(_SAME_PROTECT):
        text = text.replace(_SAME_MARK.format(i), word)
    return text

_UNIT_MAP = {
    "g": "克", "G": "克", "gram": "克", "grams": "克", "公克": "克", "克": "克",
    "ml": "毫升", "ML": "毫升", "cc": "毫升", "毫升": "毫升",
    "kg": "公斤", "KG": "公斤", "公斤": "公斤",
    "个": "个", "個": "个", "只": "只", "块": "块", "塊": "块",
    "片": "片", "条": "条", "條": "条", "杯": "杯", "瓣": "瓣",
    "颗": "颗", "顆": "颗", "粒": "粒",
    "汤匙": "汤匙", "湯匙": "汤匙", "大匙": "汤匙", "tbsp": "汤匙",
    "茶匙": "茶匙", "小匙": "茶匙", "tsp": "茶匙",
}
_SKIP_KEYS = {"emoji", "code", "id", "type", "mode", "source", "endpoint",
              "model", "engine", "build", "query", "step_images", "image",
              "image_url", "url"}


def normalize_text(text):
    if not isinstance(text, str) or not text:
        return text
    out = text
    for pattern, repl in _COMPILED_RULES:
        out = pattern.sub(repl, out)
    out = _normalize_same(out)
    return out.strip()


def normalize_unit(unit):
    value = str(unit or "").strip()
    return _UNIT_MAP.get(value, value)


def normalize_payload(obj, key=None):
    """递归规范化所有文本值；菜式 emoji、编号、状态字段保持原样。"""
    if isinstance(obj, str):
        if key in _SKIP_KEYS:
            return obj
        if key == "unit":
            return normalize_unit(obj)
        return normalize_text(obj)
    if isinstance(obj, dict):
        return {k: normalize_payload(v, k) for k, v in obj.items()}
    if isinstance(obj, list):
        return [normalize_payload(v, key) for v in obj]
    return obj


# ---------------------------------------------------------------- 1c. 过敏原调整
def apply_allergy_adjustment(payload, recipe, user_text):
    """用户提到过敏／忌口时，基于当前这道菜给出明确提示，不生成假菜。"""
    allergens = detect_allergens(user_text)
    if not allergens:
        return None
    safety = recipe.get("safety") or {}
    declared = _clean_allergens(safety.get("allergens"))

    conflicts = []
    for name in declared:
        if allergen_matches(name, allergens) and name not in conflicts:
            conflicts.append(name)
    for ing in (recipe.get("ingredients") or []):
        if not isinstance(ing, dict):
            continue
        name = str(ing.get("name") or "")
        if not name or name in conflicts:
            continue
        if allergen_matches(name, allergens):
            conflicts.append(name)

    names = "、".join(allergens)
    if conflicts:
        listed = "、".join(conflicts[:6])
        warning = (
            f"过敏原提示：你提到{names}相关过敏或不耐，而这道菜的食材／过敏原标示包含"
            f"{listed}。建议改用无{names}的替代品，或改选其他菜式；"
            "现成调味料与加工制品的成分标签亦须逐一核对。"
        )
        for ing in (recipe.get("ingredients") or []):
            if not isinstance(ing, dict):
                continue
            name = str(ing.get("name") or "")
            if name not in conflicts:
                continue
            note = str(ing.get("note") or "").strip()
            ing["note"] = (note + "；" if note else "") + f"⚠️ 含{names}，过敏者应更换或省略"
    else:
        warning = (
            f"过敏原提示：你提到{names}相关过敏或不耐；这道菜已标示的食材中未发现该类过敏原，"
            "仍请核对现成调味料与加工制品的成分标签。"
        )

    adjustment = {
        "detected": allergens,
        "conflicts": conflicts,
        "summary": warning,
        "note": "本提示仅依据已收录的食材与过敏原标示，不能替代医疗建议；严重过敏者请避免食用并咨询医生。",
    }
    payload["allergy_adjustment"] = adjustment
    reply = str(payload.get("reply") or "").strip()
    payload["reply"] = warning + ("\n\n" + reply if reply else "")
    tips = list(payload.get("tips") or [])
    if warning not in tips:
        tips.append(warning)
    payload["tips"] = tips
    return adjustment


# ---------------------------------------------------------------- 对外主入口
def apply_recipe_policy(payload, user_text=""):
    """在繁体转换前套用输出规范。

    type == "recipe"：五项全做（少盐少糖、厨具、书面语、单位、安全精简）。
    其余回复（推荐卡、引导语）：仅做文稿规范化，确保整篇回覆皆为书面语。
    """
    if not isinstance(payload, dict):
        return payload
    if payload.get("type") != "recipe":
        return normalize_payload(payload)
    payload = dict(payload)
    recipe = dict(payload.get("recipe") or {})
    recipe["ingredients"] = [
        dict(ing) if isinstance(ing, dict) else ing
        for ing in (recipe.get("ingredients") or [])
    ]
    recipe["safety"] = dict(recipe.get("safety") or {})
    payload["recipe"] = recipe

    diet = detect_diet(user_text)
    adjustment = adjust_seasoning(recipe, diet)
    if adjustment:
        payload["diet_adjustment"] = adjustment

    payload["tools"] = infer_tools(payload)
    payload["tips"] = rebuild_tips(payload, recipe, diet)
    recipe["safety"] = slim_safety(recipe["safety"], diet)
    # 过敏／忌口在安全提醒重建之后叠加，确保不会被通用精简规则洗掉
    apply_allergy_adjustment(payload, recipe, user_text)

    return normalize_payload(payload)
