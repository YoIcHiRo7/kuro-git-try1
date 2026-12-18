import { t } from '../i18n';
import type { CompanionGiftKind } from './types';

function tr(key: string, fallback: string, vars?: Record<string, string | number>): string {
  const raw = t(key);
  let text = raw && raw !== key ? raw : fallback;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
    }
  }
  return text;
}

export function formatMonthDay(isoDate: string): { month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!m) return null;
  return { month: Number(m[2]), day: Number(m[3]) };
}

export const companionCopy = {
  loadSurge(): string {
    return tr('companion.msg_load_surge', '今天敲了平时快两倍，手歇一会吧');
  },
  loadSurgeBtn(): string {
    return tr('companion.btn_rest', '歇一会');
  },
  newRecord(count: number): string {
    return tr('companion.msg_new_record', '破咱俩纪录啦，今天已经 {n} 下了', {
      n: count.toLocaleString(),
    });
  },
  lateNight(): string {
    return tr('companion.msg_late_night', '有点困了…但你没睡，我也再陪一会');
  },
  lateNightRecall(month: number, day: number): string {
    return tr('companion.msg_late_night_recall', '上次这么晚，还是 {m} 月 {d} 号呢', {
      m: month,
      d: day,
    });
  },
  morningAfterLate(): string {
    return tr('companion.msg_morning_after_late', '昨晚咱俩睡得有点晚呀，今天慢点来');
  },
  focusStretch(): string {
    return tr('companion.msg_focus_stretch', '我伸了个懒腰，你也活动下肩膀？');
  },
  focusWater(): string {
    return tr('companion.msg_focus_water', '先喝口水吧，我帮你看着键盘');
  },
  focusOkBtn(): string {
    return tr('companion.btn_ok', '好呀');
  },
  reunionShort(): string {
    return tr('companion.msg_reunion_short', '好几天没听到键盘响了，你回来啦');
  },
  reunionLong(): string {
    return tr('companion.msg_reunion_long', '桌上没长灰，我都帮你盯着呢');
  },
  anniversary(days: number): string {
    if (days >= 365 && days % 365 === 0) {
      const years = Math.round(days / 365);
      return tr('companion.msg_anniversary_year', '不知不觉已经陪你 {y} 周年啦，以后也要一起敲键盘', {
        y: years,
      });
    }
    switch (days) {
      case 7:
        return tr('companion.msg_anniversary_7', '已经陪你敲满一周键盘啦，手感越来越熟了');
      case 30:
        return tr('companion.msg_anniversary_30', '满一个月啦，桌角已经彻底变成我的地盘了');
      case 52:
        return tr('companion.msg_anniversary_52', '今天是相伴第 52.1 天，偷偷比个小爱心');
      case 60:
        return tr('companion.msg_anniversary_60', '在一起满两个月（60 天）啦，谢谢你每天带着我');
      case 90:
        return tr('companion.msg_anniversary_90', '一起走过一整个季节（90 天）啦，继续陪你');
      case 180:
        return tr('companion.msg_anniversary_180', '一转眼陪你敲了半年（180 天）键盘啦，真好');
      case 520:
        return tr('companion.msg_anniversary_520', '今天是咱俩在一起的第 520 天，最喜欢主人啦');
      case 521:
        return tr('companion.msg_anniversary_521', '第 521 天也要继续赖在你的桌角不走');
      case 1000:
        return tr('companion.msg_anniversary_1000', '一起敲满 1000 天啦！我已经是你的老伙计了');
      default:
        return tr('companion.msg_anniversary', '今天是咱俩一起敲键盘的第 {d} 天', { d: days });
    }
  },
  worryTossed(): string {
    return tr('companion.msg_worry_tossed', '烦心事帮你拍走啦');
  },
  giftTooltip(kind: CompanionGiftKind): string {
    switch (kind) {
      case 'ginkgo':
        return tr('companion.gift_ginkgo', '猫猫叼来一片银杏叶，点击收下');
      case 'dried_fish':
        return tr('companion.gift_fish', '猫猫送你一条小鱼干，点击收下');
      case 'candy':
        return tr('companion.gift_candy', '猫猫推来一颗小糖，点击收下');
      case 'paper_star':
        return tr('companion.gift_star', '猫猫折了一颗小星星，点击收下');
      default:
        return tr('companion.gift_clover', '猫猫捡到一片四叶草，点击收下');
    }
  },
  giftClaimed(count: number): string {
    return tr('companion.msg_gift_claimed', '收进了小礼物盒（共 {n} 件）', { n: count });
  },
};
