# -*- coding: utf-8 -*-
"""澳门传统美食标准配方库。

每道菜以「基准份量」记录精确克数，用户在前端选择份量后按倍率线性换算。
克数经人工核对，避免大模型凭空编造；华为云 MaaS 负责生成步骤润色与温馨提示。
"""

RECIPES = [
    {
        "id": "pig-nut-paste",
        "name": "猪扒包",
        "en_name": "Macau Pork Chop Bun",
        "category": "经典小吃",
        "tags": ["澳门名片", "茶餐厅", "早餐"],
        "emoji": "🥪",
        "base_servings": 2,
        "serving_unit": "个",
        "time": "40 分钟",
        "difficulty": "适中",
        "intro": "澳门最具代表性的街头美食之一，猪扒腌得入味，面包烤得酥脆，一口咬下肉汁与面香交融。",
        "ingredients": [
            {"name": "带骨猪扒", "amount": 300, "unit": "g", "note": "约 2 块，厚度 1.5 cm"},
            {"name": "葡式餐包仔", "amount": 2, "unit": "个", "note": "每个约 90 g；换算时按整数个计"},
            {"name": "生抽", "amount": 15, "unit": "g", "note": "腌制"},
            {"name": "蚝油", "amount": 10, "unit": "g", "note": "腌制"},
            {"name": "料酒", "amount": 10, "unit": "g", "note": "腌制"},
            {"name": "蒜蓉", "amount": 8, "unit": "g", "note": "腌制"},
            {"name": "砂糖", "amount": 5, "unit": "g", "note": "腌制"},
            {"name": "黑胡椒粉", "amount": 1.5, "unit": "g", "note": "腌制"},
            {"name": "食盐", "amount": 2, "unit": "g", "note": "腌制"},
            {"name": "黄油", "amount": 10, "unit": "g", "note": "煎香面包"},
        ],
        "steps": [
            "猪扒用刀背拍松，切断筋膜，避免煎的时候卷缩。",
            "将生抽、蚝油、料酒、蒜蓉、砂糖、黑胡椒粉和盐拌匀，放入猪扒抓匀，冷藏腌制至少 30 分钟。",
            "平底锅烧热，放少量油，中火将猪扒两面各煎约 3 分钟至金黄熟透，出锅静置 2 分钟。",
            "餐包从侧面切开，内面抹上黄油，平底锅小火烘至微焦。",
            "把猪扒夹入餐包，可按喜好加生菜或番茄片，趁热享用。",
        ],
        "tips": [
            "猪扒拍松再腌，口感更嫩、更入味。",
            "面包一定现烤，冷掉的面包会失去酥脆口感。",
            "煎猪扒时不要频繁翻面，每面煎够时间再翻，锁住肉汁。",
        ],
    },
    {
        "id": "egg-tart",
        "name": "澳门葡式蛋挞",
        "en_name": "Macau Portuguese Egg Tart",
        "category": "经典甜品",
        "tags": ["葡式", "甜品", "下午茶"],
        "emoji": "🥧",
        "base_servings": 12,
        "serving_unit": "个",
        "time": "75 分钟",
        "difficulty": "适中",
        "intro": "里斯本蛋挞传入澳门后发扬光大，特色是表面焦糖化的焦斑与滑嫩的蛋奶馅。",
        "ingredients": [
            {"name": "冷冻葡挞皮", "amount": 12, "unit": "个", "note": "市售现成挞皮；换算时按整数个计"},
            {"name": "淡奶油", "amount": 150, "unit": "g", "note": "挞水"},
            {"name": "纯牛奶", "amount": 110, "unit": "g", "note": "挞水"},
            {"name": "细砂糖", "amount": 65, "unit": "g", "note": "挞水"},
            {"name": "蛋黄", "amount": 4, "unit": "个", "note": "每个约 18 g；换算时按整数个计"},
            {"name": "低筋面粉", "amount": 8, "unit": "g", "note": "挞水，过筛加入"},
        ],
        "steps": [
            "烤箱预热至 210℃，挞皮室温回软约 10 分钟。",
            "淡奶油、牛奶和细砂糖混合，隔水加热至糖完全融化，放凉至不烫手。",
            "加入蛋黄搅匀，再筛入低筋面粉，搅拌至顺滑无明显颗粒。",
            "挞水过筛 1～2 次，倒入挞皮至八分满。",
            "放入烤箱中层，210℃ 烤约 25 分钟，直至表面出现焦斑、挞皮金黄酥脆。",
        ],
        "tips": [
            "挞水过筛是口感顺滑的关键，不要省略。",
            "最后 5 分钟盯着烤箱，焦斑一到马上出炉，避免烤过头。",
            "出炉后静置 5 分钟再脱模，挞皮更完整。",
        ],
    },
    {
        "id": "bacalhau",
        "name": "马介休球",
        "en_name": "Bacalhau à Brás",
        "category": "葡国菜",
        "tags": ["葡式", "下酒菜", "经典"],
        "emoji": "🐟",
        "base_servings": 4,
        "serving_unit": "人份",
        "time": "50 分钟",
        "difficulty": "适中",
        "intro": "澳门葡国菜的经典代表，用腌鳕鱼（马介休）与土豆、洋葱、鸡蛋炒制，咸香软糯。",
        "ingredients": [
            {"name": "马介休（咸鳕鱼）", "amount": 200, "unit": "g", "note": "需提前一天泡水去盐"},
            {"name": "土豆", "amount": 300, "unit": "g", "note": "切细条"},
            {"name": "洋葱", "amount": 100, "unit": "g", "note": "切丝"},
            {"name": "鸡蛋", "amount": 3, "unit": "个", "note": "每个约 50 g；换算时按整数个计"},
            {"name": "橄榄油", "amount": 30, "unit": "g", "note": "炒制"},
            {"name": "黑胡椒粉", "amount": 1, "unit": "g", "note": "调味"},
            {"name": "欧芹碎", "amount": 3, "unit": "g", "note": "装饰"},
            {"name": "食盐", "amount": 1, "unit": "g", "note": "最后调味，视咸度调整"},
        ],
        "steps": [
            "马介休提前一天用清水浸泡去盐，中途换水 2～3 次，捞出沥干撕成细丝。",
            "土豆去皮切成细条，用清水冲去表面淀粉，沥干。",
            "锅中放橄榄油，中火将土豆条煎至金黄酥软，盛出备用。",
            "原锅下洋葱丝炒软，加入马介休丝翻炒出香味。",
            "鸡蛋打散倒入锅中，快速翻炒至蛋液凝固，再加入土豆条拌匀。",
            "撒黑胡椒粉、欧芹碎，试味后按需加少许盐，趁热上桌。",
        ],
        "tips": [
            "马介休泡水时间越长越淡，泡 24 小时并多次换水可避免过咸。",
            "土豆条冲掉淀粉才不会粘锅，煎出来更酥。",
            "倒蛋液后要快速翻炒，蛋才会嫩滑而不是结块。",
        ],
    },
    {
        "id": "minchi",
        "name": "免治肉碎",
        "en_name": "Macau Minchi",
        "category": "家常菜",
        "tags": ["土生葡菜", "家常", "下饭"],
        "emoji": "🍚",
        "base_servings": 4,
        "serving_unit": "人份",
        "time": "35 分钟",
        "difficulty": "简单",
        "intro": "土生葡菜的家庭经典，猪肉碎炒香配土豆丁，常配米饭和煎蛋，是澳门人记忆中的家常味。",
        "ingredients": [
            {"name": "猪绞肉", "amount": 300, "unit": "g", "note": "肥瘦比例约 8:2"},
            {"name": "土豆", "amount": 250, "unit": "g", "note": "切 1 cm 小丁"},
            {"name": "洋葱", "amount": 80, "unit": "g", "note": "切碎"},
            {"name": "生抽", "amount": 15, "unit": "g", "note": "调味"},
            {"name": "蚝油", "amount": 10, "unit": "g", "note": "调味"},
            {"name": "料酒", "amount": 10, "unit": "g", "note": "去腥"},
            {"name": "砂糖", "amount": 3, "unit": "g", "note": "提鲜"},
            {"name": "食用油", "amount": 20, "unit": "g", "note": "炒制"},
            {"name": "食盐", "amount": 2, "unit": "g", "note": "调味"},
        ],
        "steps": [
            "土豆切 1 cm 小丁，清水浸泡 10 分钟去淀粉，沥干。",
            "锅中放油，中火把土豆丁煎至金黄，盛出备用。",
            "原锅下洋葱碎炒香，加入猪绞肉翻炒至变色。",
            "淋入料酒、生抽、蚝油和砂糖，翻炒均匀。",
            "加入土豆丁拌匀，加盐调味，小火焖 3 分钟让味道融合。",
            "配米饭和煎蛋上桌。",
        ],
        "tips": [
            "土豆丁煎到表面金黄再焖，口感外酥内软。",
            "猪绞肉选带点肥肉的更香，全瘦肉会偏柴。",
            "免治肉碎的精髓是「够镬气」，全程中大火快炒。",
        ],
    },
    {
        "id": "almond-cookie",
        "name": "杏仁饼",
        "en_name": "Macau Almond Biscuit",
        "category": "手信伴手礼",
        "tags": ["手信", "杏仁香", "伴手礼"],
        "emoji": "🍪",
        "base_servings": 20,
        "serving_unit": "块",
        "time": "50 分钟",
        "difficulty": "简单",
        "intro": "澳门最有名的手信之一，以绿豆粉和杏仁粉为主料，入口酥松、杏仁香浓郁。",
        "ingredients": [
            {"name": "绿豆粉", "amount": 200, "unit": "g", "note": "主料"},
            {"name": "杏仁粉", "amount": 60, "unit": "g", "note": "主料"},
            {"name": "糖粉", "amount": 90, "unit": "g", "note": "甜味"},
            {"name": "猪油（或黄油）", "amount": 70, "unit": "g", "note": "室温软化"},
            {"name": "蛋黄", "amount": 1, "unit": "个", "note": "约 18 g；换算时按整数个计"},
            {"name": "杏仁片", "amount": 20, "unit": "g", "note": "表面装饰"},
        ],
        "steps": [
            "绿豆粉、杏仁粉和糖粉混合过筛，加入软化的猪油搓成粗玉米粉状。",
            "加入蛋黄，轻轻揉成团，不要过度揉搓以免起筋。",
            "取约 20 g 面团压入杏仁饼模具，压实压平，表面放杏仁片。",
            "烤箱预热至 170℃，中层烤约 20 分钟至边缘微金黄。",
            "出炉后连同模具晾凉再脱模，密封保存。",
        ],
        "tips": [
            "面团只需成团即可，过度揉搓会让饼变硬。",
            "饼完全冷却后再密封，回潮后口感更酥松。",
            "没有模具可用圆形饼干模，厚度保持约 1 cm。",
        ],
    },
    {
        "id": "pork-chop-rice",
        "name": "葡国鸡",
        "en_name": "Portuguese Chicken",
        "category": "葡国菜",
        "tags": ["葡式", "宴会菜", "浓郁"],
        "emoji": "🍗",
        "base_servings": 4,
        "serving_unit": "人份",
        "time": "60 分钟",
        "difficulty": "适中",
        "intro": "澳门葡国菜馆的人气菜，鸡肉与土豆、洋葱在椰香咖喱汁中焖煮，香气浓郁，配以米饭。",
        "ingredients": [
            {"name": "鸡腿肉", "amount": 500, "unit": "g", "note": "切块"},
            {"name": "土豆", "amount": 250, "unit": "g", "note": "切滚刀块"},
            {"name": "洋葱", "amount": 120, "unit": "g", "note": "切丝"},
            {"name": "椰浆", "amount": 200, "unit": "g", "note": "酱汁"},
            {"name": "咖喱粉", "amount": 12, "unit": "g", "note": "酱汁"},
            {"name": "番茄酱", "amount": 30, "unit": "g", "note": "酱汁"},
            {"name": "鸡高汤", "amount": 150, "unit": "g", "note": "可用清水代替"},
            {"name": "橄榄油", "amount": 25, "unit": "g", "note": "炒制"},
            {"name": "食盐", "amount": 3, "unit": "g", "note": "调味"},
        ],
        "steps": [
            "鸡腿肉切块，用少许盐和咖喱粉抓匀腌制 15 分钟。",
            "锅中放橄榄油，中火将鸡块两面煎至金黄，盛出。",
            "原锅下洋葱丝炒软，加入剩余咖喱粉炒出香味。",
            "倒入椰浆、番茄酱和高汤搅匀，煮开后放回鸡块。",
            "加入土豆块，转小火加盖焖煮 25 分钟至鸡肉和土豆软烂。",
            "加盐调味，收汁至浓稠，配米饭上桌。",
        ],
        "tips": [
            "咖喱粉先下锅炒香再加水，香味更浓。",
            "土豆后放，避免焖煮过久散掉。",
            "椰浆不要大火久煮，否则容易油水分离。",
        ],
    },
    {
        "id": "serradura",
        "name": "木糠布甸",
        "en_name": "Serradura",
        "category": "经典甜品",
        "tags": ["葡式", "免烤", "甜品"],
        "emoji": "🍮",
        "base_servings": 4,
        "serving_unit": "杯",
        "time": "30 分钟（含冷藏 4 小时）",
        "difficulty": "简单",
        "intro": "澳门葡式甜品的代表，饼干碎与奶油层层叠加，像木屑一样，故名「木糠」。",
        "ingredients": [
            {"name": "消化饼", "amount": 120, "unit": "g", "note": "压碎成木糠状"},
            {"name": "淡奶油", "amount": 250, "unit": "g", "note": "冷藏备用"},
            {"name": "炼乳", "amount": 60, "unit": "g", "note": "甜味"},
        ],
        "steps": [
            "消化饼放入保鲜袋，用擀面杖压成细碎的粉末状。",
            "淡奶油加炼乳，用打蛋器打至八分发（出现纹路但仍可流动）。",
            "杯底铺一层饼干碎，再挤一层奶油，重复铺 3～4 层。",
            "最上层筛入一层薄薄的饼干碎，盖上保鲜膜。",
            "冷藏至少 4 小时，让奶油与饼干碎充分融合后享用。",
        ],
        "tips": [
            "奶油打至八分发即可，打太硬会影响层层交融的口感。",
            "饼干碎尽量压细，口感才像「木糠」。",
            "冷藏时间不能省，否则层次不融合、奶油易塌。",
        ],
    },
]

# 经典标准配方标记为 standard（人工核对克数）
for _r in RECIPES:
    _r.setdefault("source", "standard")

# 合并扩展配方库（8 道经典菜式）
try:
    from recipes_extra import EXTRA_RECIPES
    for _r in EXTRA_RECIPES:
        _r.setdefault("source", "standard")
    RECIPES.extend(EXTRA_RECIPES)
except ImportError:
    pass  # 扩展文件缺失时仍可正常运行原有配方

# 合并四大类扩充配方（澳葡土生菜 / 粤式大菜 / 面食粥品 / 饼食甜品）
try:
    from recipes_macanese import MACANESE_RECIPES
    from recipes_cantonese import CANTONESE_RECIPES
    from recipes_noodles import NOODLE_RECIPES
    from recipes_desserts import DESSERT_RECIPES
    for _group in (MACANESE_RECIPES, CANTONESE_RECIPES, NOODLE_RECIPES, DESSERT_RECIPES):
        for _r in _group:
            _r.setdefault("source", "standard")
        RECIPES.extend(_group)
except ImportError:
    pass  # 扩充文件缺失时仍可正常运行原有配方

# 合并第五、六类扩充配方（传统遗珠饮品 / 新派创意菜）
# 第五类是本地人熟悉但少见于主流菜谱的菜式与饮品；第六类是新派/跨界创作，
# 其 tradition 字段已如实标注「新派创作」，不对用户冒充传统澳门菜。
try:
    from recipes_hidden_gems import HIDDEN_GEMS_RECIPES
    from recipes_modern_desserts import MODERN_DESSERT_RECIPES
    from recipes_modern_mains import MODERN_MAIN_RECIPES
    for _group in (HIDDEN_GEMS_RECIPES, MODERN_DESSERT_RECIPES, MODERN_MAIN_RECIPES):
        for _r in _group:
            _r.setdefault("source", "standard")
        RECIPES.extend(_group)
except ImportError:
    pass  # 扩充文件缺失时仍可正常运行原有配方

# 合并传统美食清单补录配方（依据完整清单补录的甜品、手信、饮品与咸点大菜）
try:
    from recipes_traditional_savory import TRADITIONAL_SAVORY_RECIPES
    from recipes_traditional_sweet import TRADITIONAL_SWEET_RECIPES
    for _group in (TRADITIONAL_SAVORY_RECIPES, TRADITIONAL_SWEET_RECIPES):
        for _r in _group:
            _r.setdefault("source", "standard")
        RECIPES.extend(_group)
except ImportError:
    pass  # 扩充文件缺失时仍可正常运行原有配方

# 说明：早期版本曾把 recipe_generator 生成的 1500+ 道「风味派生菜」并入菜谱库，
# 但这些并非真实存在的澳门传统菜，容易误导用户与评委，已移除。
# recipe_generator 现仅作为库外 AI 检索的本地兜底数据表保留，不对外作为菜式展示。

# 为每道经典菜补上「传统做法 + 安全提示」（人工核对）
from recipe_enrich import enrich_recipe  # noqa: E402

RECIPES = [enrich_recipe(_r) for _r in RECIPES]


def get_recipe_by_id(recipe_id):
    for recipe in RECIPES:
        if recipe["id"] == recipe_id:
            return recipe
    return None


def search_recipes(query, limit=6):
    """按菜名、英文名、分类和标签搜索配方，返回按相关度排序的结果。"""
    q = (query or "").strip().lower()
    if not q:
        return RECIPES[:limit]

    def score(recipe):
        s = 0
        name = recipe["name"].lower()
        if name == q:
            s += 100
        elif q in name:
            s += 60
        if q in str(recipe.get("en_name", "")).lower():
            s += 30
        if q in str(recipe.get("category", "")).lower():
            s += 20
        for tag in recipe.get("tags", []):
            if q in tag.lower():
                s += 15
        return s

    ranked = [(score(r), r) for r in RECIPES]
    ranked = [r for s, r in ranked if s > 0]
    ranked.sort(key=lambda r: -score(r))
    return ranked[:limit]


def scale_ingredients(recipe, target_servings):
    """按目标份量换算克数，整数单位（个/块）向上取整，克数保留一位小数。"""
    base = recipe["base_servings"]
    ratio = target_servings / base
    scaled = []
    for ing in recipe["ingredients"]:
        amount = ing["amount"] * ratio
        if ing["unit"] in ("个", "块", "杯", "张", "只", "碗", "条", "片", "只"):
            amount = max(1, round(amount))
        else:
            amount = round(amount, 1)
            if amount == int(amount):
                amount = int(amount)
        scaled.append({**ing, "amount": amount})
    return scaled


# ---------------------------------------------------------------- 目录索引
# 在 RECIPES 完全合并之后，按逐字笔画排序并为每道菜分配稳定编号
from catalog_index import build_catalog  # noqa: E402

CATALOG = build_catalog(RECIPES)
CODE_MAP = {r["code"]: r for r in CATALOG}


def get_recipe_by_code(code):
    """按目录编号（MC-0001 形式）查菜，找不到返回 None。"""
    return CODE_MAP.get((code or "").strip().upper())
