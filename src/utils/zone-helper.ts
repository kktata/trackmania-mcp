// src/utils/zone-helper.ts
// ͨ�õ�������zoneId ���ߺ��� (�� Tool ��ֱ�ӵ���)

import { zonesApi } from "../api/zones.js";

let commonZonesCache: Record<string, string> = {};
let initialized = false;

export async function initZoneHelper(): Promise<void> {
  if (initialized) return;
  commonZonesCache = await zonesApi.getCommonZones();
  initialized = true;
}

// 【zone-fallback】英文/拼音别名表：Nadeo zones 的中国省市名是中文，用户传英文时先转换
const ZONE_ALIASES: Record<string, string> = {
  hubei: "湖北省", hunan: "湖南省", henan: "河南省", hebei: "河北省",
  hainan: "海南省", shanxi: "陕西省", shandong: "山东省",
  "shan-xi": "陕西省", "shan xi": "陕西省",
  guangdong: "广东省", guangxi: "广西壮族自治区", jiangsu: "江苏省",
  zhejiang: "浙江省", anhui: "安徽省", fujian: "福建省", jiangxi: "江西省",
  shanghai: "上海市", beijing: "北京市", tianjin: "天津市", chongqing: "重庆市",
  sichuan: "四川省", guizhou: "贵州省", yunnan: "云南省",
  liaoning: "辽宁省", jilin: "吉林省", heilongjiang: "黑龙江省",
  gansu: "甘肃省", qinghai: "青海省", taiwan: "台湾省", "inner mongolia": "内蒙古自治区",
  xinjiang: "新疆维吾尔自治区", tibet: "西藏自治区", ningxia: "宁夏回族自治区",
  shenzhen: "深圳市", guangzhou: "广州市", hangzhou: "杭州市", nanjing: "南京市",
  chengdu: "成都市", wuhan: "武汉市", xian: "西安市", changsha: "长沙市",
  "hong kong": "香港特别行政区", macau: "澳门特别行政区", macao: "澳门特别行政区",
};

// 小写转中文：省名/市名常见简称映射
const CN_ALIASES: Record<string, string> = {
  "湖北": "湖北省", "湖南": "湖南省", "河南": "河南省", "河北": "河北省",
  "广东": "广东省", "江苏": "江苏省", "浙江": "浙江省", "山东": "山东省",
  "四川": "四川省", "陕西": "陕西省", "上海": "上海市", "北京": "北京市",
  "武汉": "武汉市", "深圳": "深圳市", "成都": "成都市", "西安": "西安市",
};

// 【zone-fallback】getZoneId 改为 async：
// 第 1 层：预置常用表精确匹配（零开销）
// 第 2 层：预置表子串模糊匹配
// 第 3 层：全量 /zones/ 回退（支持中国省份/城市、全球任意地区，1h 缓存）
export async function getZoneId(name: string): Promise<string | undefined> {
  // 归一化：英文/简称 → 中文全称
  const lower = name.toLowerCase().trim();
  if (ZONE_ALIASES[lower]) name = ZONE_ALIASES[lower];
  else if (CN_ALIASES[name]) name = CN_ALIASES[name];
  if (!initialized) {
    console.warn("zone-helper: 未初始化，尝试自动初始化...");
    await initZoneHelper();
  }
  // 第 1 层：预置表精确匹配
  if (commonZonesCache[name]) return commonZonesCache[name];
  // 第 2 层：预置表子串模糊匹配
  const keys = Object.keys(commonZonesCache);
  const match = keys.find((k) => k.toLowerCase().includes(name.toLowerCase()));
  if (match) return commonZonesCache[match];
  // 第 3 层：全量 zones 回退（中国省份/城市、全球任意地区）
  const zoneId = await zonesApi.findZoneIdByName(name);
  return zoneId ?? undefined;
}

export function getAllCommonZones(): Record<string, string> {
  return { ...commonZonesCache };
}
