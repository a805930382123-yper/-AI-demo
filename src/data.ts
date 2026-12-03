export type Scene = 'daily' | 'diagnosis' | 'holiday';
export type Group = 'pause' | 'clear' | 'introduce';
export const inventoryActionLabels = { replenish: '日常进货', pause: '暂停进货', clear: '促销活动', introduce: '新品试卖' } as const;
export type InventoryActionKind = keyof typeof inventoryActionLabels;
export const isInventoryActionKind = (page: string): page is InventoryActionKind => Object.hasOwn(inventoryActionLabels, page);
export type Page = 'today' | 'inventory-scope' | 'inventory' | 'inventory-review' | 'inventory-decision-review' | 'platform-campaigns' | 'platform-trial' | 'holiday' | InventoryActionKind;
export type AdminPage = 'overview' | 'stores' | 'rules' | 'monitor';
export type Status = 'pending' | 'selected' | 'draft' | 'held' | 'pushed' | 'done' | 'ignored';

export interface Product {
  name: string;
  spec: string;
  price: number;
  qty: number;
  reason: string;
  unit: '箱' | '提' | '件';
  group?: Group;
  profit?: number;
  unavailable?: boolean;
  deferred?: boolean;
  advice?: string;
  confidence?: number;
  confidenceReason?: string;
  expiryWatch?: boolean;
}

export const inventory: Record<Scene, Product[]> = {
  daily: [
    { name: '农夫山泉天然水', spec: '550ml × 24 瓶', price: 32, qty: 5, unit: '箱', profit: 16, reason: '按你店里的习惯，周末多备了 2 箱。' },
    { name: '可口可乐', spec: '330ml × 24 听', price: 48, qty: 4, unit: '箱', profit: 18, reason: '下午买冰饮的人多，冰柜只剩一层。' },
    { name: '雪花勇闯天涯', spec: '500ml × 12 听', price: 58, qty: 4, unit: '箱', profit: 20, reason: '晚饭后卖得快，现货撑不到周末。' },
    { name: '红牛维生素饮料', spec: '250ml × 24 罐', price: 102, qty: 2, unit: '箱', profit: 24, reason: '早班和夜班顾客经常买，货架快空了。' },
    { name: '统一冰红茶', spec: '500ml × 15 瓶', price: 38, qty: 3, unit: '箱', profit: 14, reason: '按你店里的习惯，给周末多留 2 箱。' },
    { name: '康师傅红烧牛肉面', spec: '105g × 24 袋', price: 52, qty: 3, unit: '箱', profit: 20, reason: '下班时常被顺手带走，货架剩得少。' },
    { name: '全麦火腿三明治', spec: '110g × 8 份', price: 48, qty: 2, unit: '箱', profit: 16, reason: '上班族早上买得集中，明早就需要。' },
    { name: '伊利纯牛奶', spec: '250ml × 24 盒', price: 57, qty: 2, unit: '提', profit: 15, reason: '附近居民常整提买，余货只够卖两天。' },
    { name: '奥利奥原味夹心饼干', spec: '97g × 20 包', price: 72, qty: 2, unit: '箱', profit: 18, reason: '放学后销量稳定，补上货架空位。' },
    { name: '卫龙大面筋', spec: '65g × 30 袋', price: 49, qty: 2, unit: '箱', profit: 16, reason: '常和冰饮一起卖，周末前适合补一批。' },
    { name: '脉动青柠口味', spec: '600ml × 15 瓶', price: 55, qty: 2, unit: '箱', profit: 20, reason: '近几天卖得更快，下午容易断货。' },
    { name: '统一阿萨姆奶茶', spec: '500ml × 15 瓶', price: 46, qty: 0, unit: '箱', unavailable: true, reason: '供应商目前没有现货。' },
    { name: '娃哈哈八宝粥', spec: '360g × 12 罐', price: 45, qty: 2, unit: '箱', confidence: 58, confidenceReason: '近期有效销售记录偏少，补货需求暂不明确。', reason: '早餐时偶尔有人买，可以先补两箱。' },
    { name: '旺旺仙贝', spec: '52g × 20 袋', price: 52, qty: 1, unit: '箱', confidence: 64, confidenceReason: '最近到货尚未完成盘点，账面余货待核对。', reason: '周末零食卖得快，可以少量备货。' },
  ],
  diagnosis: [
    { name: '冰糖雪梨饮料', spec: '500ml × 15 瓶', price: 42, qty: 1, unit: '箱', group: 'pause', reason: '近 28 天只卖了 2 瓶，建议先停采。' },
    { name: '草莓夹心威化', spec: '80g × 24 包', price: 51, qty: 1, unit: '箱', group: 'pause', reason: '连续三周很少有人买。' },
    { name: '无糖黑咖啡', spec: '280ml × 15 瓶', price: 78, qty: 1, unit: '箱', group: 'pause', reason: '原味咖啡更受欢迎，这款可以先停。' },
    { name: '香葱苏打饼干', spec: '100g × 24 包', price: 64, qty: 1, unit: '箱', group: 'pause', reason: '货架还有不少，近期也没卖几包。' },
    { name: '原味豆奶', spec: '250ml × 16 盒', price: 43, qty: 1, unit: '箱', group: 'pause', reason: '早餐顾客更常选鲜奶。' },
    { name: '陈皮梅', spec: '90g × 20 袋', price: 76, qty: 1, unit: '箱', group: 'pause', reason: '上一次进的货还有大半。' },
    { name: '老北京酸梅汤', spec: '300ml × 12 瓶', price: 45, qty: 1, unit: '箱', group: 'clear', reason: '这一批卖得慢，可以搭配热销水饮出清。', advice: '建议做 8 折促销，或与畅销水饮捆绑搭售。' },
    { name: '原味小蛋糕', spec: '85g × 20 包', price: 48, qty: 1, unit: '箱', group: 'clear', reason: '同架新货走得更快，先卖完这一批。', advice: '把这批放到收银台旁，设置两件优惠。' },
    { name: '海苔味薯片', spec: '70g × 20 袋', price: 54, qty: 1, unit: '箱', group: 'clear', reason: '本周只卖了几袋，适合做组合促销。', advice: '搭配罐装可乐做周末组合。' },
    { name: '椰香芒果布丁', spec: '120g × 12 杯', price: 38, qty: 1, unit: '箱', group: 'clear', expiryWatch: true, reason: '这一批离到期越来越近。', advice: '先按批次检查保质期，再把较早到期的放前排。' },
    { name: '元气森林白桃气泡水', spec: '480ml × 15 瓶', price: 42, qty: 2, unit: '箱', group: 'introduce', profit: 16, reason: '附近同类店这款气泡水卖得不错。' },
    { name: '东方树叶茉莉花茶', spec: '500ml × 15 瓶', price: 52, qty: 2, unit: '箱', group: 'introduce', profit: 18, reason: '周边顾客常买无糖茶，摆在冰柜容易被看到。' },
    { name: '照烧鸡肉饭团', spec: '105g × 8 个', price: 36, qty: 1, unit: '箱', group: 'introduce', profit: 20, reason: '附近门店饭团早晨卖得快，可以先小量试卖。' },
    { name: '低温原味酸奶', spec: '135g × 12 杯', price: 44, qty: 1, unit: '箱', group: 'introduce', profit: 16, reason: '附近居民早餐常买，适合和三明治一起摆。', confidence: 74, confidenceReason: '同商圈早餐试销记录较少，推荐仍需更多销量验证。' },
    { name: '青柠苏打水', spec: '330ml × 24 罐', price: 46, qty: 1, unit: '箱', group: 'introduce', profit: 15, confidence: 53, confidenceReason: '同商圈试销门店偏少，暂时缺乏参考。', reason: '附近有门店开始试卖，可以先上少量。' },
    { name: '椰子味威化', spec: '90g × 18 袋', price: 49, qty: 1, unit: '箱', group: 'pause', confidence: 64, confidenceReason: '近期断供天数较多，销量偏低的原因尚不明确。', reason: '最近卖得少，可以先缓一缓。' },
  ],
  holiday: [
    { name: '农夫山泉天然水', spec: '550ml × 24 瓶', price: 42, qty: 12, unit: '箱', reason: '假期户外活动多，矿泉水优先备。' },
    { name: '可口可乐', spec: '330ml × 24 听', price: 62, qty: 16, unit: '箱', reason: '家庭聚餐多，整箱冰可乐好卖。' },
    { name: '雪花勇闯天涯', spec: '500ml × 12 听', price: 78, qty: 16, unit: '箱', reason: '晚间聚餐容易多买几罐。' },
    { name: '乐事原味薯片', spec: '70g × 20 袋', price: 76, qty: 12, unit: '箱', reason: '假期看剧和串门常顺手买。' },
    { name: '东方树叶乌龙茶', spec: '500ml × 15 瓶', price: 63, qty: 12, unit: '箱', reason: '天气偏热，无糖茶卖得更快。' },
    { name: '青岛经典啤酒', spec: '500ml × 12 听', price: 62, qty: 14, unit: '箱', reason: '门店晚间啤酒销量向来稳定。' },
    { name: '佳得乐蓝莓味', spec: '600ml × 15 瓶', price: 62, qty: 14, unit: '箱', deferred: true, reason: '高温时容易卖得快，预算宽裕可以加。' },
    { name: '洽洽香瓜子', spec: '160g × 20 袋', price: 86, qty: 7, unit: '箱', deferred: true, reason: '家庭聚会会买，可以按预算补。' },
    { name: '德芙丝滑牛奶巧克力', spec: '43g × 12 条', price: 96, qty: 5, unit: '箱', deferred: true, reason: '串门时有人买，优先级稍低。' },
    { name: '汇源橙汁', spec: '1L × 12 盒', price: 110, qty: 2, unit: '箱', confidence: 58, confidenceReason: '门店缺少这款商品的历史节日销量。', reason: '节日聚餐时可能需要大瓶果汁。' },
    { name: '盼盼手撕面包', spec: '105g × 20 袋', price: 69, qty: 2, unit: '箱', confidence: 64, confidenceReason: '供应商尚未确认节前到货时间。', reason: '出门的顾客可能会带几袋当早餐。' },
  ],
};

export type Item = Product & { id: string; scene: Scene; regional?: boolean };
export const scenes: Scene[] = ['diagnosis', 'daily', 'holiday'];
export const trialItem: Item = {
  id: 'regional-oolong', regional: true, scene: 'diagnosis', group: 'introduce', name: '东方树叶无糖乌龙茶',
  spec: '500ml × 15 瓶', price: 45, profit: 18, qty: 1, unit: '箱',
  reason: '周边社区店近期无糖茶需求大涨，先试一箱，看看本店的销量。',
};
export const regionalTrialItems: Item[] = [trialItem, {
  id: 'regional-puer', regional: true, scene: 'diagnosis', group: 'introduce', name: '东方树叶青柑普洱',
  spec: '500ml × 15 瓶', price: 48, profit: 17, qty: 1, unit: '箱',
  reason: '彩华将这款无糖茶列入华东社区店试销，可以先用一箱观察本店动销。',
}];
export const items: Item[] = [...regionalTrialItems, ...scenes.flatMap(scene => inventory[scene].map((item, index) => ({ ...item, scene, id: scene + (index + 1) })))];
export const sceneNames: Record<Scene, string> = { daily: '日常补货', diagnosis: '每周货盘诊断', holiday: '国庆 7 天备货' };
export const sourceNames: Record<Scene, string> = { daily: '日常补货', diagnosis: '新品试销', holiday: '国庆备货' };
export const sceneCodes: Record<Scene, string> = { daily: 'P0-1', diagnosis: 'P0-2', holiday: 'P1' };
export const groupNames: Record<Group, string> = { pause: '暂停进货', clear: '促销清库', introduce: '新品试卖' };
export const storeName = '幸福里社区便利店';
export const budget = 6000;
export const minimum = 1500;
export const savingThreshold = 1800;
export const money = (value: number) => '¥' + value.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
// getRandomValues also works when the demo is opened over a local Wi-Fi address.
export const newId = () => crypto.getRandomValues(new Uint32Array(4)).join('-');

export const stores = [
  { name: storeName, region: '华东', type: '社区商圈', checks: [98, 96, 99, 97, 94], bd: '试点样板店', budget: 6000, preference: '包装水、冰饮、鲜食', holiday: '待确认' },
  { name: '翠湖邻里便利店', region: '华东', type: '社区商圈', checks: [95, 94, 96, 94, 91], bd: '例行跟进', budget: 5200, preference: '牛奶、饼干、包装水', holiday: '已确认执行清单' },
  { name: '星河广场快客店', region: '华南', type: '办公商圈', checks: [97, 95, 98, 92, 95], bd: '例行跟进', budget: 7500, preference: '咖啡、鲜食、口香糖', holiday: '已确认执行清单' },
  { name: '新港路好邻居', region: '华南', type: '社区商圈', checks: [86, 89, 91, 83, 79], bd: '高忽略率待跟进', budget: 4200, preference: '啤酒、即食面、袋装零食', holiday: '缺口预警' },
  { name: '未来城鲜选便利', region: '华东', type: '办公商圈', checks: [93, 97, 95, 96, 92], bd: '补录鲜食资料', budget: 5500, preference: '饭团、三明治、茶饮', holiday: '待确认' },
  { name: '学府路便民店', region: '华北', type: '校园商圈', checks: [90, 93, 92, 87, 86], bd: '核对货架库存', budget: 3800, preference: '汽水、膨化零食、牛奶', holiday: '缺口预警' },
];

export const checkNames = ['完整率', '编码一致性', '时间连续性', '异常值', '账实准确率'];
export const storeWeakCategories = ['甜味饮料', '夹心威化', '果味布丁'];
// 样板店最近一次盘点：近 28 天零售件数、现存件数、在途采购单位数。
const sampleLedger: Record<Scene, [number, number, number][]> = {
  daily: [[1120, 36, 0], [980, 27, 0], [510, 8, 0], [448, 9, 0], [560, 15, 0], [364, 7, 0], [196, 4, 0], [490, 26, 0], [385, 11, 0], [672, 20, 0], [392, 10, 0], [230, 11, 1], [84, 12, 0], [120, 16, 1]],
  diagnosis: [[2, 19, 0], [5, 31, 0], [3, 14, 0], [7, 36, 0], [6, 25, 0], [4, 38, 0], [8, 82, 0], [12, 64, 0], [9, 73, 0], [10, 78, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [5, 21, 0]],
  holiday: [[1120, 36, 0], [980, 27, 0], [510, 8, 0], [890, 48, 2], [760, 39, 1], [640, 44, 0], [310, 22, 0], [260, 33, 0], [180, 18, 1], [190, 21, 0], [240, 44, 1]],
};
export function itemFacts(item: Item) {
  if (item.regional) return { sales28: 0, onHand: 0, inTransit: 0, pack: 15, unsoldDays: undefined };
  const index = Number(item.id.slice(item.scene.length)) - 1;
  const [sales28, onHand, inTransit] = sampleLedger[item.scene][index];
  const pack = Number(item.spec.match(/×\s*(\d+)/)?.[1] ?? 1);
  // 样板店最近交易记录补充了冰红茶近 4 天的零销量信号。
  return { sales28, onHand, inTransit, pack, unsoldDays: item.id === 'daily5' ? 4 : undefined };
}
export function forecast(weather: boolean) {
  const temperatures = weather ? [34, 35, 36, 35, 34, 32, 31] : [29, 30, 32, 31, 30, 28, 27];
  const sales = weather ? [418, 456, 492, 470, 441, 419, 386] : [360, 392, 425, 408, 382, 365, 340];
  return temperatures.map((temperature, i) => ({ date: '10/' + (i + 1), temperature, sales: sales[i] }));
}
export const reviewRows = [
  ['包装水', 1120, 1186], ['碳酸饮料', 680, 621], ['啤酒', 748, 809], ['休闲零食', 542, 483], ['即食鲜食', 310, 322],
] as const;

// 社区商圈试点汇总样本，仅展示按品类合并后的销售情况。
export const peerSamples = [
  { name: '元气森林白桃气泡水', shops: 12, weeklyUnits: 28 },
  { name: '东方树叶茉莉花茶', shops: 15, weeklyUnits: 32 },
  { name: '照烧鸡肉饭团', shops: 8, weeklyUnits: 19 },
  { name: '低温原味酸奶', shops: 7, weeklyUnits: 14 },
  { name: '青柠苏打水', shops: 3, weeklyUnits: 6 },
];
