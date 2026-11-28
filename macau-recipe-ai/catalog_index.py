# -*- coding: utf-8 -*-
"""菜谱目录索引：汉字笔画表 + 逐字笔画排序 + 稳定编号。

设计要点：
- 菜名只用到 84 个汉字（另有 2 个全角括号），因此内置一份完整笔画表，
  排序不依赖任何外部库，结果确定、可复现、可核对。
- 排序键 = 菜名逐字笔画数序列，再以菜名字符串兜底（逐字比较笔画，
  首字相同则比第二字，依此类推）。
- 编号按排序后的顺序分配 MC-0001…MC-NNNN，因此「目录顺序 = 编号顺序」，
  用户看目录念编号即可查询。
"""

import re

# 84 个菜名用字，按下方顺序一一对应笔画数（依据通用规范汉字笔画）
_STROKE_CHARS = (
    "云仁介休免凉凤凰包卷吞咖喱国土子布式意扒拌挞排木杂杏柳椒椰水汁治洲澳"
    "炒炖炸烤烩焖焗煎煮煲牛猪球生甸碎粥糖糠肉腐腩花茄菇葡蒜蒸蘑虾蛋蟹豆豉"
    "门青非面饭饼香马骨鱼鲈鲜鳕鸡鸭黑"
    "忌廉黄姜粉西蓉白酒蚬乳捞劳清汤金钱盒砵仔枝竹羊八宝通菜盆沙丹锦卤手打"
    "油糕红茶甘露果糊喳咋焦雪蛤瓜耳糯不甩软结龙须虫王年嫁女瓦奶冰萝咸柠"
    "七桑格利亚洋酥传"
)
_STROKE_NUMS = [
    4, 4, 4, 6, 7, 10, 4, 11, 5, 8, 7, 8, 12, 8, 3, 3,
    5, 6, 13, 5, 8, 9, 11, 4, 6, 7, 9, 12, 12, 4, 5, 8,
    9, 15, 8, 8, 9, 10, 10, 11, 11, 13, 12, 13, 4, 11, 11, 5,
    7, 13, 12, 16, 17, 6, 14, 13, 7, 8, 11, 12, 13, 14, 19, 9,
    11, 19, 7, 11, 3, 8, 8, 9, 7, 9, 9, 3, 9, 8, 13, 14,
    19, 7, 10, 12,
    # 扩充 75 字（传统美食清单补录新菜名用字）
    7, 13, 11, 9, 10, 6, 13, 5, 10, 10, 8, 10, 7, 11, 6, 8,
    10, 11, 10, 5, 8, 6, 6, 2, 8, 10, 11, 9, 7, 4, 13, 7, 4,
    5, 8, 16, 6, 9, 5, 21, 8, 15, 12, 8, 12, 11, 12, 5, 6,
    20, 4, 5, 8, 9, 5, 9, 6, 4, 6, 13, 3, 4, 5, 6, 11,
    9, 9, 2, 10, 10, 7, 6, 9, 12, 6,
]

assert len(_STROKE_CHARS) == len(_STROKE_NUMS), "笔画表字与数量对不上"

STROKES = dict(zip(_STROKE_CHARS, _STROKE_NUMS))
STROKES["（"] = 0
STROKES["）"] = 0

UNKNOWN_STROKE = 20  # 未收录字排在有笔画数据的字之后
CODE_PREFIX = "MC"


def stroke_of(char):
    return STROKES.get(char, UNKNOWN_STROKE)


def stroke_sequence(name):
    return tuple(stroke_of(ch) for ch in name)


def stroke_sort_key(recipe):
    """逐字笔画数序列 + 菜名兜底，保证排序稳定。"""
    return (stroke_sequence(recipe["name"]), recipe["name"])


def build_catalog(recipes):
    """按笔画排序并为每道菜写入编号，返回排序后的目录列表。

    注意：recipes 中的字典会被原地加上 code / first_stroke 字段，
    因此 RECIPES 里的对象同样带有这些字段。
    """
    ordered = sorted(recipes, key=stroke_sort_key)
    for index, recipe in enumerate(ordered, start=1):
        recipe["code"] = f"{CODE_PREFIX}-{index:04d}"
        recipe["first_stroke"] = stroke_of(recipe["name"][0])
    return ordered


def make_code_map(catalog):
    return {r["code"]: r for r in catalog}


def get_by_code(catalog, code):
    return make_code_map(catalog).get(code)


# ---------------------------------------------------------------- 编号识别
# 支持：MC-0037 / mc0037 / 编号37 / 编号：0037 / 第37号 / 37号 / 0037（纯四位）
_CODE_PATTERNS = [
    re.compile(r"\bMC[\s\-]?(\d{1,4})\b", re.I),
    re.compile(r"编号\s*[:：]?\s*(\d{1,4})"),
    re.compile(r"第\s*(\d{1,4})\s*号"),
    re.compile(r"(?<!\d)(\d{1,4})\s*号(?![份个块杯只条人])"),
    re.compile(r"(?<!\d)(\d{4})(?!\d)"),
]


def extract_code(text):
    """从用户输入里抽出规范化编号，找不到返回 None。"""
    text = text or ""
    for pattern in _CODE_PATTERNS:
        m = pattern.search(text)
        if m:
            num = int(m.group(1))
            if num >= 1:
                return f"{CODE_PREFIX}-{num:04d}"
    return None


# ---------------------------------------------------------------- 笔画筛选
_STROKE_QUERY = [
    re.compile(r"(?:首字)?笔画\s*[:：]?\s*(\d{1,2})\s*画?"),
    re.compile(r"(?<!\d)(\d{1,2})\s*画(?!\d)"),
]


def parse_stroke_query(q):
    """识别「5画」「笔画 12」「首字 8 画」这类查询，返回笔画数或 None。"""
    q = (q or "").strip()
    for pattern in _STROKE_QUERY:
        m = pattern.search(q)
        if m:
            n = int(m.group(1))
            if 1 <= n <= 21:
                return n
    return None
