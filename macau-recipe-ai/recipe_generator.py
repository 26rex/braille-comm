# -*- coding: utf-8 -*-
"""澳门/葡式风味菜式生成器。

用「主料 × 烹饪技法 × 风味」的确定性组合，生成 1500+ 道菜式。
每道菜的克数由数据表 + 规则计算得出（不是大模型自由生成），
因此依然满足「精准克数、可复现」的作品核心。

与 recipes.py 中 15 道人工核对的经典标准配方分开标注：
- source = "standard"  → 经典标准配方（人工核对）
- source = "generated" → 风味派生菜式（确定性规则生成）
"""

# ---------------------------------------------------------------- 主料表
# amount 为 4 人份基准克数
MAIN_INGREDIENTS = [
    {"key": "chicken",    "name": "鸡腿肉",   "short": "鸡",     "amount": 500, "unit": "g", "emoji": "🍗", "note": "切块",       "prefer": "焗"},
    {"key": "porkchop",   "name": "猪扒",     "short": "猪扒",   "amount": 400, "unit": "g", "emoji": "🥩", "note": "约 4 块",    "prefer": "煎"},
    {"key": "porkmince",  "name": "猪绞肉",   "short": "肉碎",   "amount": 350, "unit": "g", "emoji": "🍖", "note": "肥瘦 8:2",   "prefer": "炒"},
    {"key": "beef",       "name": "牛腩",     "short": "牛腩",   "amount": 450, "unit": "g", "emoji": "🥩", "note": "切块",       "prefer": "炖"},
    {"key": "beefsteak",  "name": "牛柳",     "short": "牛柳",   "amount": 400, "unit": "g", "emoji": "🥩", "note": "切片",       "prefer": "煎"},
    {"key": "shrimp",     "name": "鲜虾仁",   "short": "鲜虾",   "amount": 350, "unit": "g", "emoji": "🍤", "note": "去虾线",     "prefer": "炒"},
    {"key": "fish",       "name": "鲈鱼",     "short": "鲈鱼",   "amount": 500, "unit": "g", "emoji": "🐟", "note": "约 1 条",    "prefer": "蒸"},
    {"key": "cod",        "name": "鳕鱼",     "short": "鳕鱼",   "amount": 400, "unit": "g", "emoji": "🐟", "note": "切块",       "prefer": "焗"},
    {"key": "crab",       "name": "水蟹",     "short": "水蟹",   "amount": 500, "unit": "g", "emoji": "🦀", "note": "约 2 只",    "prefer": "煲"},
    {"key": "egg",        "name": "鸡蛋",     "short": "蛋",     "amount": 4,   "unit": "个", "emoji": "🥚", "note": "约 200 g",   "prefer": "炒"},
    {"key": "tofu",       "name": "豆腐",     "short": "豆腐",   "amount": 400, "unit": "g", "emoji": "🧈", "note": "切块",       "prefer": "焖"},
    {"key": "potato",     "name": "土豆",     "short": "土豆",   "amount": 400, "unit": "g", "emoji": "🥔", "note": "切块",       "prefer": "焗"},
    {"key": "eggplant",   "name": "茄子",     "short": "茄子",   "amount": 350, "unit": "g", "emoji": "🍆", "note": "切条",       "prefer": "焖"},
    {"key": "pepper",     "name": "青椒",     "short": "青椒",   "amount": 300, "unit": "g", "emoji": "🫑", "note": "切块",       "prefer": "炒"},
    {"key": "mushroom",   "name": "蘑菇",     "short": "蘑菇",   "amount": 300, "unit": "g", "emoji": "🍄", "note": "切片",       "prefer": "烩"},
    {"key": "rice",       "name": "大米",     "short": "饭",     "amount": 250, "unit": "g", "emoji": "🍚", "note": "洗净沥干",   "prefer": "焗"},
    {"key": "noodle",     "name": "竹升面",   "short": "面",     "amount": 250, "unit": "g", "emoji": "🍜", "note": "碱水面",     "prefer": "煮"},
    {"key": "pasta",      "name": "意面",     "short": "意面",   "amount": 250, "unit": "g", "emoji": "🍝", "note": "干面",       "prefer": "烩"},
    {"key": "ribs",       "name": "猪肋排",   "short": "排骨",   "amount": 500, "unit": "g", "emoji": "🍖", "note": "斩件",       "prefer": "烤"},
    {"key": "duck",       "name": "鸭腿肉",   "short": "鸭",     "amount": 450, "unit": "g", "emoji": "🦆", "note": "切块",       "prefer": "焗"},
]

# ---------------------------------------------------------------- 烹饪技法表
METHODS = [
    {
        "key": "bake", "name": "焗", "time": "50 分钟", "difficulty": "适中",
        "oil": {"name": "橄榄油", "amount": 20, "unit": "g"},
        "base": [
            {"name": "洋葱", "amount": 100, "unit": "g"},
            {"name": "马苏里拉芝士", "amount": 80, "unit": "g"},
            {"name": "番茄酱", "amount": 40, "unit": "g"},
        ],
        "steps": [
            "{main}洗净切块，用少许盐腌 15 分钟。",
            "锅中放橄榄油，洋葱丝炒软，加入{main}翻炒至变色。",
            "加入番茄酱和{flavor_ing}拌匀，铺入烤盘。",
            "表面均匀撒上马苏里拉芝士。",
            "烤箱预热至 200℃，中层焗烤 20 分钟至表面金黄微焦。",
            "出炉静置 5 分钟再上桌。",
        ],
        "tips": ["芝士要铺满才能拉丝，焗到微焦最香。", "{main}先煎香再焗，成品香味更足。"],
    },
    {
        "key": "panfry", "name": "煎", "time": "30 分钟", "difficulty": "简单",
        "oil": {"name": "食用油", "amount": 20, "unit": "g"},
        "base": [
            {"name": "蒜蓉", "amount": 10, "unit": "g"},
            {"name": "生抽", "amount": 15, "unit": "g"},
        ],
        "steps": [
            "{main}擦干水分，用盐、生抽和{flavor_ing}抓匀腌 15 分钟。",
            "平底锅烧热放油，中火放入{main}。",
            "每面煎约 3 分钟至金黄熟透，中途不要频繁翻面。",
            "出锅静置 2 分钟锁住肉汁。",
            "撒蒜蓉点缀，趁热上桌。",
        ],
        "tips": ["下锅前一定要擦干水分，否则会溅油且不易上色。", "每面煎够时间再翻，锁住肉汁。"],
    },
    {
        "key": "stew", "name": "炖", "time": "80 分钟", "difficulty": "适中",
        "oil": {"name": "食用油", "amount": 20, "unit": "g"},
        "base": [
            {"name": "洋葱", "amount": 100, "unit": "g"},
            {"name": "姜", "amount": 10, "unit": "g"},
            {"name": "鸡高汤", "amount": 400, "unit": "g"},
        ],
        "steps": [
            "{main}洗净切块，冷水下锅加姜片焯水，捞出冲净浮沫。",
            "锅中放油，洋葱块炒软，加入{flavor_ing}炒出香味。",
            "放入{main}翻炒均匀，倒入鸡高汤，大火煮开。",
            "转小火加盖慢炖 45 分钟至{main}软烂入味。",
            "大火收汁至浓稠，试味后上桌。",
        ],
        "tips": ["焯水后要冲净浮沫，汤底才清亮。", "小火慢炖是软烂的关键，别用大火催。"],
    },
    {
        "key": "stirfry", "name": "炒", "time": "25 分钟", "difficulty": "简单",
        "oil": {"name": "食用油", "amount": 20, "unit": "g"},
        "base": [
            {"name": "蒜蓉", "amount": 10, "unit": "g"},
            {"name": "洋葱", "amount": 80, "unit": "g"},
            {"name": "生抽", "amount": 15, "unit": "g"},
        ],
        "steps": [
            "{main}处理干净，切成适口大小，沥干备用。",
            "锅中放油烧热，下蒜蓉和洋葱爆香。",
            "加入{flavor_ing}炒出香味，倒入{main}大火快炒。",
            "沿锅边淋入生抽，快速翻炒至{main}熟透。",
            "全程大火约 5～8 分钟，出锅装盘。",
        ],
        "tips": ["全程大火快炒，才有「镬气」。", "食材下锅前沥干，避免出水变煮。"],
    },
    {
        "key": "steam", "name": "蒸", "time": "30 分钟", "difficulty": "简单",
        "oil": {"name": "香油", "amount": 10, "unit": "g"},
        "base": [
            {"name": "姜丝", "amount": 10, "unit": "g"},
            {"name": "葱花", "amount": 15, "unit": "g"},
            {"name": "生抽", "amount": 15, "unit": "g"},
        ],
        "steps": [
            "{main}处理干净，抹上{flavor_ing}腌 10 分钟。",
            "盘中铺姜丝，放上{main}。",
            "水开后上锅，大火蒸 12 分钟至熟透。",
            "倒掉盘中多余汁水，撒葱花。",
            "淋上生抽和烧热的香油即可。",
        ],
        "tips": ["一定要水开后再上锅，计时才准。", "蒸好后倒掉盘中汁水，可去腥味。"],
    },
    {
        "key": "roast", "name": "烤", "time": "60 分钟", "difficulty": "适中",
        "oil": {"name": "橄榄油", "amount": 20, "unit": "g"},
        "base": [
            {"name": "蒜蓉", "amount": 15, "unit": "g"},
            {"name": "洋葱", "amount": 80, "unit": "g"},
        ],
        "steps": [
            "{main}洗净擦干，用{flavor_ing}和橄榄油抹匀，冷藏腌 30 分钟。",
            "烤盘铺洋葱丝，放上{main}。",
            "烤箱预热至 200℃，放入中层烤 30 分钟。",
            "中途翻面一次并补刷腌料。",
            "烤至表面金黄，静置 5 分钟再切件上桌。",
        ],
        "tips": ["腌料要抹满每一面，烤出来才均匀入味。", "出炉静置几分钟，肉汁不会流失。"],
    },
    {
        "key": "deepfry", "name": "炸", "time": "35 分钟", "difficulty": "适中",
        "oil": {"name": "食用油", "amount": 300, "unit": "g"},
        "base": [
            {"name": "低筋面粉", "amount": 60, "unit": "g"},
            {"name": "面包糠", "amount": 80, "unit": "g"},
            {"name": "鸡蛋", "amount": 1, "unit": "个"},
        ],
        "steps": [
            "{main}切块，用{flavor_ing}和少许盐腌 15 分钟。",
            "依次裹一层面粉、一层蛋液、一层面包糠。",
            "锅中油烧至 170℃（筷子插入冒小泡）。",
            "分批下锅炸约 4 分钟至金黄酥脆，捞出沥油。",
            "稍晾凉后装盘，配酱料上桌。",
        ],
        "tips": ["油温不够会吸油，170℃ 最合适。", "分批下锅，一次太多会降温变软。"],
    },
    {
        "key": "braise", "name": "焖", "time": "50 分钟", "difficulty": "适中",
        "oil": {"name": "食用油", "amount": 20, "unit": "g"},
        "base": [
            {"name": "洋葱", "amount": 100, "unit": "g"},
            {"name": "生抽", "amount": 20, "unit": "g"},
            {"name": "鸡高汤", "amount": 300, "unit": "g"},
        ],
        "steps": [
            "{main}洗净切块，沥干备用。",
            "锅中放油，洋葱炒软，加入{flavor_ing}炒香。",
            "放入{main}翻炒，倒入生抽和鸡高汤。",
            "大火煮开后转小火加盖焖 25 分钟。",
            "开盖大火收汁至浓稠，试味后上桌。",
        ],
        "tips": ["焖的过程中不要频繁开盖，温度会掉。", "收汁要大火，酱汁才会挂在食材上。"],
    },
    {
        "key": "boil", "name": "煮", "time": "30 分钟", "difficulty": "简单",
        "oil": {"name": "香油", "amount": 10, "unit": "g"},
        "base": [
            {"name": "姜", "amount": 10, "unit": "g"},
            {"name": "鸡高汤", "amount": 500, "unit": "g"},
            {"name": "青菜", "amount": 100, "unit": "g"},
        ],
        "steps": [
            "{main}处理干净，姜切片备用。",
            "锅中倒入鸡高汤，加姜片和{flavor_ing}煮开。",
            "放入{main}，中火煮 12～15 分钟至熟透。",
            "青菜最后 2 分钟下锅烫熟。",
            "淋香油、试味后连汤上桌。",
        ],
        "tips": ["高汤是汤底鲜味的关键，别用清水代替。", "青菜后放，保持翠绿不软烂。"],
    },
    {
        "key": "congee", "name": "煲", "time": "70 分钟", "difficulty": "适中",
        "oil": {"name": "香油", "amount": 10, "unit": "g"},
        "base": [
            {"name": "大米", "amount": 150, "unit": "g"},
            {"name": "姜丝", "amount": 10, "unit": "g"},
            {"name": "葱花", "amount": 15, "unit": "g"},
            {"name": "鸡高汤", "amount": 600, "unit": "g"},
        ],
        "steps": [
            "大米洗净，加少许香油拌匀腌 20 分钟，煮出的粥更绵滑。",
            "{main}处理干净，斩件备用。",
            "锅中倒入鸡高汤，水开后下大米，转小火熬 40 分钟。",
            "放入{main}和姜丝，加入{flavor_ing}，继续煮 10 分钟。",
            "撒葱花、试味后即可。",
        ],
        "tips": ["大米先用油腌过，粥底更绵滑。", "海鲜类最后放，避免久煮变老。"],
    },
    {
        "key": "ragout", "name": "烩", "time": "40 分钟", "difficulty": "适中",
        "oil": {"name": "黄油", "amount": 20, "unit": "g"},
        "base": [
            {"name": "洋葱", "amount": 80, "unit": "g"},
            {"name": "淡奶油", "amount": 100, "unit": "g"},
            {"name": "低筋面粉", "amount": 15, "unit": "g"},
        ],
        "steps": [
            "{main}处理干净，切成适口大小。",
            "锅中放黄油，洋葱碎炒软，筛入面粉炒匀。",
            "分次加入淡奶油搅匀，再加入{flavor_ing}煮成浓稠酱汁。",
            "放入{main}，小火烩 12～15 分钟至熟透入味。",
            "试味后装盘，趁热享用。",
        ],
        "tips": ["奶油酱汁不要大火久煮，否则容易油水分离。", "面粉先炒再加水，酱汁才不会结块。"],
    },
    {
        "key": "cold", "name": "凉拌", "time": "20 分钟", "difficulty": "简单",
        "oil": {"name": "香油", "amount": 10, "unit": "g"},
        "base": [
            {"name": "蒜蓉", "amount": 10, "unit": "g"},
            {"name": "生抽", "amount": 15, "unit": "g"},
            {"name": "香醋", "amount": 15, "unit": "g"},
        ],
        "steps": [
            "{main}洗净，切成适口大小，焯水或煎熟后放凉。",
            "蒜蓉、生抽、香醋和{flavor_ing}调成凉拌汁。",
            "把凉拌汁淋在{main}上，拌匀。",
            "淋香油，冷藏 10 分钟让味道融合。",
            "取出装盘即可。",
        ],
        "tips": ["食材一定要放凉再拌，否则会出水稀释味道。", "冷藏 10 分钟更入味，但别久放。"],
    },
]

# ---------------------------------------------------------------- 风味表
FLAVORS = [
    {"key": "portuguese", "name": "葡式", "ing": "橄榄油和黑胡椒", "ingredients": [
        {"name": "黑胡椒粉", "amount": 1.5, "unit": "g"},
        {"name": "月桂叶", "amount": 1, "unit": "g"},
    ], "desc": "葡式调味，黑胡椒与月桂叶带出澳门土生葡菜的香气"},
    {"key": "curry", "name": "咖喱", "ing": "咖喱粉和椰浆", "ingredients": [
        {"name": "咖喱粉", "amount": 12, "unit": "g"},
        {"name": "椰浆", "amount": 100, "unit": "g"},
    ], "desc": "咖喱与椰浆，澳门街头最熟悉的浓郁风味"},
    {"key": "garlic", "name": "蒜香", "ing": "蒜蓉和黄油", "ingredients": [
        {"name": "蒜蓉", "amount": 20, "unit": "g"},
        {"name": "黄油", "amount": 15, "unit": "g"},
    ], "desc": "蒜香浓郁，黄油让口感更圆润"},
    {"key": "tomato", "name": "茄汁", "ing": "番茄酱", "ingredients": [
        {"name": "番茄酱", "amount": 40, "unit": "g"},
        {"name": "砂糖", "amount": 5, "unit": "g"},
    ], "desc": "酸甜开胃的番茄酱汁，葡国菜馆的常见做法"},
    {"key": "coconut", "name": "椰香", "ing": "椰浆", "ingredients": [
        {"name": "椰浆", "amount": 120, "unit": "g"},
    ], "desc": "椰浆带来南欧与南洋交融的柔和香气"},
    {"key": "blackbean", "name": "豉汁", "ing": "豆豉和生抽", "ingredients": [
        {"name": "豆豉", "amount": 15, "unit": "g"},
        {"name": "生抽", "amount": 10, "unit": "g"},
    ], "desc": "豉汁咸香，是粤澳家常的经典味型"},
    {"key": "blackpepper", "name": "黑椒", "ing": "黑胡椒粉和蚝油", "ingredients": [
        {"name": "黑胡椒粉", "amount": 3, "unit": "g"},
        {"name": "蚝油", "amount": 15, "unit": "g"},
    ], "desc": "黑椒辛香配蚝油鲜味，茶餐厅人气口味"},
    {"key": "original", "name": "原味", "ing": "盐和白胡椒", "ingredients": [
        {"name": "食盐", "amount": 3, "unit": "g"},
        {"name": "白胡椒粉", "amount": 1, "unit": "g"},
    ], "desc": "清淡原味，突出食材本身"},
]

# ---------------------------------------------------------------- 组合合法性过滤
# 某些主料不适合某些技法，避免生成"凉拌米饭""炸青菜"这类不合理菜式
INVALID_PAIRS = {
    "煲": {"porkchop", "porkmince", "beefsteak", "tofu", "eggplant", "pepper", "mushroom", "pasta", "ribs"},
    "煮": {"porkchop", "ribs", "pasta", "rice"},
    "凉拌": {"porkchop", "porkmince", "beef", "beefsteak", "rice", "ribs", "duck", "egg"},
    "炸": {"rice", "noodle", "pasta", "pepper", "crab"},
    "焗": {"noodle", "pepper"},
    "蒸": {"rice", "pasta", "noodle"},
    "烩": {"rice", "crab", "egg"},
    "烤": {"tofu", "noodle", "pasta", "rice"},
    "炖": {"egg", "noodle", "pasta", "rice"},
    "焖": {"egg", "noodle", "pasta", "rice"},
    "炒": {"rice", "crab"},
    "煎": {"rice", "noodle", "pasta", "crab"},
}


def is_valid(main, method):
    return main["key"] not in INVALID_PAIRS.get(method["name"], set())


def build_recipe(main, method, flavor):
    """按确定性规则生成一道菜。"""
    rid = f"g-{main['key']}-{method['key']}-{flavor['key']}"
    prefix = "" if flavor["name"] == "原味" else flavor["name"]
    name = f"{prefix}{method['name']}{main['short']}"

    ingredients = [{"name": main["name"], "amount": main["amount"],
                    "unit": main["unit"], "note": main["note"]}]
    ingredients.append(dict(method["oil"]))
    ingredients.extend(dict(i) for i in method["base"])
    ingredients.extend(dict(i) for i in flavor["ingredients"])

    steps = [s.format(main=main["name"], flavor=flavor["name"],
                      flavor_ing=flavor["ing"]) for s in method["steps"]]
    tips = [t.format(main=main["name"]) for t in method["tips"]]
    tips.append(f"{flavor['desc']}，可按个人口味微调调味料用量。")

    return {
        "id": rid,
        "name": name,
        "en_name": f"{flavor['name']} {method['name']} {main['name']}",
        "category": "葡式风味" if flavor["name"] == "葡式" else f"{flavor['name']}风味",
        "tags": [flavor["name"], method["name"], "澳门风味"],
        "emoji": main["emoji"],
        "base_servings": 4,
        "serving_unit": "人份",
        "time": method["time"],
        "difficulty": method["difficulty"],
        "intro": f"以{main['name']}为主料，用{method['name']}的技法烹调，{flavor['desc']}。",
        "ingredients": ingredients,
        "steps": steps,
        "tips": tips,
        "source": "generated",
        "main_key": main["key"],
        "method_key": method["key"],
        "flavor_key": flavor["key"],
    }


def generate_all():
    """生成全部有效菜式。"""
    result = []
    for main in MAIN_INGREDIENTS:
        for method in METHODS:
            if not is_valid(main, method):
                continue
            for flavor in FLAVORS:
                result.append(build_recipe(main, method, flavor))
    return result


GENERATED_RECIPES = generate_all()

# 供自然语言识别用的关键词索引
MAIN_KEYWORDS = {}
for m in MAIN_INGREDIENTS:
    MAIN_KEYWORDS[m["name"]] = m["key"]
    MAIN_KEYWORDS[m["short"]] = m["key"]

METHOD_KEYWORDS = {m["name"]: m["key"] for m in METHODS}
FLAVOR_KEYWORDS = {f["name"]: f["key"] for f in FLAVORS}
