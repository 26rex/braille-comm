# -*- coding: utf-8 -*-
"""菜谱目录索引：汉字笔画表 + 逐字笔画排序 + 稳定编号。

设计要点：
- 笔画表覆盖菜谱库中出现过的全部汉字（322 字，随菜谱新增字可继续补），
  取通用规范汉字笔画（与主流字典一致：花 7 画、猪 11 画、蒸 13 画），
  不依赖任何第三方库，排序确定、可复现、可核对。
- 数字、英文字母、标点没有笔画，视为「无笔画」，排序时排在汉字之后，
  因此「28天干式熟成牛排」「M9 和牛料理」不会被塞到 3 画之前。
- 排序键 = 菜名逐字笔画数序列，再以菜名字符串兜底（逐字比较笔画，
  首字相同则比第二字，依此类推）。
- 编号按排序后的顺序分配 MC-0001…MC-NNNN，因此「目录顺序 = 编号顺序」，
  用户看目录念编号即可查询。
"""

import re

# 菜名用字，按下方顺序一一对应笔画数
_STROKE_CHARS = (
    "丁三丝两串丸义乐九乳云仁介仔件休光克免八公冰凤凰切利制力加包升南"
    "卜卤卷厚叉及双古可叶名吞味和咖咸啡啤喱国地坑型塔塘士多大天头奶姜"
    "婆子官宝富小尖尾尿崩州工巧布带干年开式彩律德心思成扇手扒扬抹拆拉"
    "拿指挞捞排撞文斑料方无时星木本朱杂杏条杯松果柠核格桃梨椒椰榴橙檬"
    "比水汁江汤沙河油治波泰洲流浆浪海渠港湿滑演澳火炒炭炸烙烟烤烧烩热"
    "焗焦煎煮煲熏熟燕爆爪片牛猪玉王珍珠球理琵琶瓜瓦生田甸番瘦白皇皮盆"
    "盐盖盲碎碗秘竹第笼米籽粉粒粥糊糕糖糠糬糯紫红纽绎结羹翅翠翡老耳肉"
    "肚肠脆脚腌腐腩腿舒艇良芋芙芝花茄茶莲菜菠萝葡葱蒜蒸蓉蕾薄薯虹虾蚝"
    "蚬蛋蝴蝶蟹血袜西覆观角豆豉贝贵赖蹄车辣通避配酒酥酪酱酸酿醉金钵铁"
    "门陈雕雪露青非面音顺颂颈风饭饺饼香马驰骨鱼鱿鲜鲥鲮鸡鸭鸯鸳鹅麻黄"
    "黑龙"
)

_STROKE_NUMS = [
    2, 3, 5, 7, 7, 3, 3, 5, 2, 8, 4, 4, 4, 5, 6, 6, 6, 7, 7, 2, 4, 6, 4, 11, 4, 7,
    8, 2, 5, 5, 4, 9, 2, 7, 8, 9, 3, 3, 4, 5, 5, 5, 6, 7, 8, 8, 8, 9, 11, 11, 12, 8,
    6, 7, 9, 12, 13, 3, 6, 3, 4, 5, 5, 9, 11, 3, 8, 8, 12, 3, 6, 7, 7, 11, 6, 3, 5, 5,
    9, 3, 6, 4, 6, 11, 9, 15, 4, 9, 6, 10, 4, 5, 6, 8, 8, 8, 10, 9, 9, 10, 11, 15, 4, 12,
    10, 4, 4, 7, 9, 4, 5, 6, 6, 7, 7, 8, 8, 8, 9, 10, 10, 10, 11, 12, 12, 14, 16, 17, 4, 4,
    5, 6, 6, 7, 8, 8, 8, 8, 10, 9, 10, 10, 10, 10, 11, 12, 12, 12, 14, 15, 4, 8, 9, 9, 10, 10,
    10, 10, 10, 10, 11, 12, 13, 12, 13, 14, 15, 16, 19, 4, 4, 4, 11, 5, 4, 9, 10, 11, 11, 12, 12, 5,
    4, 5, 5, 7, 12, 14, 5, 9, 5, 9, 10, 11, 8, 13, 13, 10, 6, 11, 11, 6, 9, 10, 11, 12, 15, 16,
    16, 17, 19, 20, 12, 6, 7, 8, 9, 19, 10, 14, 14, 6, 6, 6, 7, 7, 10, 11, 12, 14, 13, 13, 12, 12,
    7, 6, 7, 6, 7, 8, 9, 10, 11, 11, 11, 12, 12, 13, 13, 13, 16, 16, 16, 9, 9, 10, 10, 11, 15, 15,
    19, 6, 10, 6, 18, 6, 7, 7, 11, 4, 9, 13, 16, 4, 14, 10, 16, 10, 10, 12, 13, 13, 14, 14, 15, 8,
    10, 10, 3, 7, 16, 11, 21, 8, 8, 9, 9, 9, 10, 11, 4, 7, 9, 9, 9, 3, 6, 9, 8, 12, 14, 15,
    16, 7, 10, 10, 10, 12, 11, 11, 12, 5,
]

assert len(_STROKE_CHARS) == len(_STROKE_NUMS), "笔画表字与数量对不上"

STROKES = dict(zip(_STROKE_CHARS, _STROKE_NUMS))
STROKES["（"] = 0
STROKES["）"] = 0

UNKNOWN_STROKE = 0      # 无笔画资料：数字、英文、标点
SORT_LAST = 999         # 排序时把无笔画者排在汉字之后
CODE_PREFIX = "MC"


def stroke_of(char):
    return STROKES.get(char, UNKNOWN_STROKE)


def stroke_sequence(name):
    return tuple(stroke_of(ch) for ch in name)


def stroke_sort_key(recipe):
    """逐字笔画数序列 + 菜名兜底，保证排序稳定。"""
    seq = tuple(SORT_LAST if n == UNKNOWN_STROKE else n
                for n in stroke_sequence(recipe["name"]))
    return (seq, recipe["name"])


def build_catalog(recipes):
    """按笔画排序并为每道菜写入编号，返回排序后的目录列表。

    注意：recipes 中的字典会被原地加上 code / first_stroke 字段，
    因此 RECIPES 里的对象同样带有这些字段。
    """
    ordered = sorted(recipes, key=stroke_sort_key)
    # 只提示「汉字缺笔画」；数字、英文、标点本来就没有笔画，不算缺资料
    missing = sorted({ch for r in ordered for ch in r["name"]
                      if "\u4e00" <= ch <= "\u9fff" and ch not in STROKES})
    if missing:
        print(f"[catalog_index] 注意：以下汉字缺笔画资料，将排在汉字之后：{''.join(missing)}")
    for index, recipe in enumerate(ordered, start=1):
        recipe["code"] = f"{CODE_PREFIX}-{index:04d}"
        recipe["first_stroke"] = stroke_of(recipe["name"][0])
    return ordered


def make_code_map(catalog):
    return {r["code"]: r for r in catalog}


def get_by_code(catalog, code):
    return make_code_map(catalog).get(code)


# ---------------------------------------------------------------- 编号识别
# 支持：MC-0037 / mc0037 / 编号37 / 编号：0037 / 第37号 / 37号 / 0037（整句只有四位数字）
# 注意：句中的四位数字（如「1000人份」）不算编号，避免把份量当成编号。
_CODE_PATTERNS = [
    re.compile(r"\bMC[\s\-]?(\d{1,4})\b", re.I),
    re.compile(r"编号\s*[:：]?\s*(\d{1,4})"),
    re.compile(r"第\s*(\d{1,4})\s*号"),
    re.compile(r"(?<!\d)(\d{1,4})\s*号(?![份个块杯只条人])"),
    re.compile(r"^(\d{1,4})$"),
]


def extract_code(text):
    """从用户输入里抽出规范化编号，找不到返回 None。"""
    text = (text or "").strip()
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
            if 1 <= n <= 30:
                return n
    return None
