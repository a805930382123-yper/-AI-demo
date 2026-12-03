import { useState } from 'react';
import { ShoppingBasket, Layers, CalendarDays, ChevronDown } from 'lucide-react';
import {
  items,
  scenes,
  sceneCodes,
  storeName,
  money,
  forecast,
  peerSamples,
  type Scene,
} from './data';
import { currentStoreFacts, currentTrial, holidaySections, confidenceBlocks, confidenceOf, eligible, type State, type Activity } from './state';
import { storeItemFacts } from './orders';
import { activeFeedback, feedbackSceneNames } from './feedback';
import { campaignItem, campaignStatus, declinedCampaigns, soldUnits } from './campaign';
import './engineHub.css';

const names = { daily: '日常补货', diagnosis: '货盘诊断', holiday: '节日备货' };
const icons = { daily: ShoppingBasket, diagnosis: Layers, holiday: CalendarDays };
const calculations = {
  daily:
    '参考近 28 天销量估计接下来 3 天的需求，扣除现货和在途货，再按整箱和本店平时的备货习惯给出建议。',
  diagnosis:
    '结合最近销量、积压余货和附近同类店的销售情况，把商品分为暂停进货、促销清库和新品试卖三类。',
  holiday:
    '结合假期客流和天气，优先给畅销商品分配整箱预算。预算放不下的商品留在暂缓区，店主仍可自行勾回。',
};
function results(state: State, scene: Scene) {
  const list = items.filter((i) => i.scene === scene && (!i.regional || (currentTrial(state).id === i.id && state.ops.trialActive && !state.ops.sampleExcluded)));
  const available = list.filter((i) => eligible(state, i) && state.lines[i.id].status === 'pending');
  const blocked = list.flatMap((i) => {
    const why = confidenceBlocks(state, i)
      ? '把握度 ' + confidenceOf(state, i) + '%，低于当前 ' + state.rules.confidence + '% 门槛'
      : state.lines[i.id].status === 'ignored'
        ? '店主已跳过' + (state.lines[i.id].expires ? '，冷却期内暂停推荐' : '')
        : i.unavailable
          ? i.reason
          : !state.eligibility[0]
            ? '门店当前暂缓接收建议'
            : '';
    return why ? [{ name: i.name, why }] : [];
  });
  return { list, available, blocked };
}
const stableRules = [
  {
    title: '周末水饮需求偏高',
    basis: '近 4 周周末连续 3 次调增水饮箱数',
    effect: '周末补货建议自动上浮',
  },
  {
    title: '新品试卖偏稳健',
    basis: '近 2 个月试销动销复盘',
    effect: '优先推荐进价 ¥50/箱以内的常销品类',
  },
  { title: '冷柜容量偏紧', basis: '历史多次调减低温鲜食箱数', effect: '鲜食单次建议不超过 4 箱' },
];
const tabNames = ['长期记忆（一店一档）', '短期记忆（日常操作与待评估）', '合作方外部数据记忆'];
const time = (at: number) =>
  new Date(at).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
function actionText(e: Activity) {
  if (e.kind === 'adjust') return e.detail;
  if (e.origin === 'admin' && e.kind === 'order') return '内部复核通过 · ' + names[e.scene];
  if (e.kind === 'order' || e.kind === 'review')
    return (
      '确认本次执行清单 · ' +
      names[e.scene] +
      ' ' +
      e.count +
      ' 项' +
      (e.kind === 'review' ? '，待内部复核' : '，已保存')
    );
  if (e.kind === 'confirm' && e.title.startsWith('确认')) {
    const name = e.title.split('｜')[1] ?? names[e.scene];
    return (
      (e.receipt?.route === 'clear' || e.title.includes('清理')
        ? '采纳促销方案'
        : e.receipt?.route === 'pause' || e.title.includes('暂停')
          ? '采纳暂停进货建议'
          : '采纳进货建议') +
      '｜' +
      name
    );
  }
  return e.title.replace('已撤销暂停', '已撤回暂缓进货建议');
}
export default function EngineHub({
  state,
  onPromote,
}: {
  state: State;
  onPromote: (event: Activity) => void;
}) {
  const [scene, setScene] = useState<Scene | null>('diagnosis');
  const [tab, setTab] = useState(0);
  const [external, setExternal] = useState<number | null>(null);
  const holiday = holidaySections(state);
  const storeFacts = currentStoreFacts(state);
  const holidaySummary = '优先保供 ' + holiday.in_plan.length + ' 项 · 超预算暂缓 ' + holiday.over_budget.length + ' 项 · 暂不备货 ' + holiday.dismissed.length + ' 项';
  const current = scene ? results(state, scene) : null;
  const examples = current
    ? (current.available.length
        ? current.available
        : current.list.filter((i) =>
            ['draft', 'done', 'held', 'pushed'].includes(state.lines[i.id].status),
          )
      ).slice(0, 1)
    : [];
  const cooling = items.filter(
    (i) => state.lines[i.id].status === 'ignored' && (i.scene === 'holiday' || (state.lines[i.id].expires ?? 0) > Date.now()),
  );
  const tracked = state.campaignBook.plans.flatMap(plan => plan.shops.filter(row => row.index === 0 && row.adoptedAt).map(row => ({ plan, row })));
  const declinedPlans = declinedCampaigns(state);
  const feedback = activeFeedback(state);
  const queue = items.filter(
    (i) =>
      ['clear', 'introduce'].includes(i.group ?? '') &&
      ['draft', 'done', 'pushed'].includes(state.lines[i.id].status) &&
      !tracked.some(({ plan }) => plan.itemId === i.id),
  );
  const days = forecast(state.rules.weather);
  const externalCards = [
    {
      name: '店铺货盘与销售',
      source: '幸福里收银与进销存记录',
      frequency: '日更',
      scenes: '日常补货、货盘诊断、节日备货',
      summary: '近 28 天销量 ' + storeFacts[0].value + ' · 现货 ' + storeFacts[1].value,
      rows: items
        .filter((i) => i.scene === 'daily')
        .slice(0, 4)
        .map(
          (i) =>
            i.name +
            ' · 28 天售出 ' +
            storeItemFacts(state, i).sales28 +
            ' 件，现货 ' +
            storeItemFacts(state, i).onHand +
            ' 件，在途 ' +
            storeItemFacts(state, i).inTransit +
            i.unit +
            '，固定进价 ' +
            money(i.price) +
            '/' +
            i.unit,
        ),
    },
    {
      name: '区域货盘动销',
      source: '彩华周边 3 公里同类店匿名汇总',
      frequency: '周更',
      scenes: '货盘诊断、新品试卖',
      summary: peerSamples.length + ' 种新品有同店型参考' + (state.ops.trialActive ? ' · 华东无糖茶区域试销计划（生效中）' : ''),
      rows: [...(state.ops.trialActive ? [currentTrial(state).name + ' · 华东首批 50 家 · 固定进价 ' + money(currentTrial(state).price) + '/箱'] : []), ...peerSamples
        .slice(0, 4)
        .map((i) => i.name + ' · ' + i.shops + ' 家同类店，每店每周约售 ' + i.weeklyUnits + ' 件')],
    },
    {
      name: '节假日与平台大促',
      source: '节日日历与彩华活动档期',
      frequency: '按档期更新',
      scenes: 'P1 节日备货、P0-1 日常补货',
      summary: '国庆 7 天 · 当前目标预算 ' + money(state.targetBudget),
      rows: [
        '9/28–9/30 · 节前备货期，优先补足常销水饮',
        '10/1–10/3 · 彩华国庆水饮推广档期，关注整箱包装水和冰饮需求',
        '去年国庆水饮动销系数 1.25 倍（较平日） · 参考家庭聚餐需求',
        '10/4–10/7 · 国庆假期后段，跟进剩余货量',
      ],
    },
    {
      name: '天气与外部环境',
      source: '区域天气预报与节日客流预估',
      frequency: '日更',
      scenes: '节日备货',
      summary: '未来 7 天最高 ' + Math.max(...days.map((i) => i.temperature)) + '℃',
      rows: days
        .slice(0, 4)
        .map(
          (i) =>
            i.date +
            ' · ' +
            i.temperature +
            '℃ · ' +
            (state.rules.weather && i.date === '10/4' ? '午后雷雨提醒' : '无降雨预警') +
            '，预计售出 ' +
            i.sales +
            ' 件',
        ),
    },
  ];
  const learned = state.learnedRules;
  return (
    <main className="hub">
      <header className="hub-title">
        <h1>经营智能体中台</h1>
        <p>
          辅助视角 · {storeName} · {state.day}
        </p>
      </header>
      <section className="hub-scenes" aria-label="三场景决策工作流">
        {scenes.map((s) => {
          const r = results(state, s),
            Icon = icons[s];
          return (
            <button
              key={s}
              className="hub-scene"
              aria-expanded={scene === s}
              onClick={() => setScene(scene === s ? null : s)}
            >
              <span className="hub-icon">
                <Icon size={20} />
              </span>
              <h2>
                {sceneCodes[s]} {names[s]}工作流
              </h2>
              <p>
                {s === 'daily'
                  ? '筛选 ' +
                    r.list.length +
                    ' 品，拦下 ' +
                    r.blocked.length +
                    ' 品，当前可推荐 ' +
                    r.available.length +
                    ' 品。'
                  : s === 'diagnosis'
                    ? '暂停进货 ' +
                      r.available.filter((i) => i.group === 'pause').length +
                      ' 项 · 促销清库 ' +
                      r.available.filter((i) => i.group === 'clear').length +
                      ' 项 · 新品试卖 ' +
                      r.available.filter((i) => i.group === 'introduce').length +
                      ' 项'
                    : '预算 ' +
                      money(state.targetBudget) +
                      ' · ' + holidaySummary}
              </p>
              <span className="hub-link">
                {scene === s ? '收起决策过程' : '展开决策过程'}
                <ChevronDown size={15} />
              </span>
            </button>
          );
        })}
      </section>
      {scene && current && (
        <section key={scene} className="hub-steps-inline" aria-label={names[scene] + '决策过程'}>
          <article>
            <h3>1 · 调用了哪些记忆与数据</h3>
            <div className="hub-row">
              <b>长期记忆</b>
              <span>
                {learned[0]?.title ??
                  stableRules[scene === 'daily' ? 0 : scene === 'diagnosis' ? 1 : 2].title}
              </span>
            </div>
            <div className="hub-row">
              <b>短期记忆</b>
              <span>
                {state.activity.find((e) => e.scene === scene)
                  ? actionText(state.activity.find((e) => e.scene === scene)!)
                  : '当前场景尚无店主操作'}
              </span>
            </div>
            <div className="hub-row">
              <b>合作方数据</b>
              <span>
                {scene === 'daily'
                  ? '近 28 天销量、现货与在途、彩华进价'
                  : scene === 'diagnosis'
                    ? '店内销量、积压余货、区域货盘动销'
                    : '历史销量、节假日日历、天气与平台进价'}
              </span>
            </div>
          </article>
          <article>
            <h3>2 · 怎么算出建议</h3>
            <p>{calculations[scene]}</p>
            {scene === 'holiday' && <strong>目标预算 {money(state.targetBudget)} · {holidaySummary}</strong>}
          </article>
          <article>
            <h3>3 · 拦掉了哪些不靠谱的商品</h3>
            <p>
              当前把握度门槛 {state.rules.confidence}% · 已拦下 {current.blocked.length} 品
            </p>
            <div className="hub-limit">
              {current.blocked.map((b) => (
                <div className="hub-row" key={b.name}>
                  <b>{b.name}</b>
                  <small>{b.why}</small>
                </div>
              ))}
            </div>
          </article>
          <article>
            <h3>4 · 怎么翻译成店主的一句话</h3>
            {examples.length ? (
              examples.map((i) => (
                <div className="hub-compare" key={i.id}>
                  <b>{i.name}</b>
                  <div className="hub-row">
                    <small>原始经营事实</small>
                    <p>
                      28 天卖出 {storeItemFacts(state, i).sales28} 件，现有 {storeItemFacts(state, i).onHand} 件，在途{' '}
                      {storeItemFacts(state, i).inTransit}
                      {i.unit}。
                    </p>
                  </div>
                  <div className="hub-emphasis">
                    <small>给店主的白话理由</small>
                    <p>{i.reason}</p>
                  </div>
                </div>
              ))
            ) : (
              <p>本场景当前没有可推荐的商品。</p>
            )}
          </article>
        </section>
      )}
      <section className="hub-memory">
        <header>
          <h2>门店记忆中枢</h2>
          <p>“越用越懂”来自记忆积累与经评估的迭代，不代表模型自行训练</p>
        </header>
        <nav className="capsules hub-nav" aria-label="记忆分类">
          {tabNames.map((n, i) => (
            <button key={n} aria-pressed={tab === i} onClick={() => setTab(i)}>
              {n}
            </button>
          ))}
        </nav>
        {tab === 0 ? (
          <div className="hub-memory-grid">
            <section className="hub-card">
              <h2>{storeName}</h2>
              <div className="hub-row">
                <b>社区便利店</b>
                <span>约 80 平方米 · 两台冷柜，低温陈列空间有限</span>
              </div>
              <div className="hub-row">
                <b>常客与品类</b>
                <span>社区家庭、通勤上班族 · 水饮与鲜食</span>
              </div>
              <div className="hub-row">
                <b>常态日均订货预算</b>
                <span>¥1,200–¥1,800</span>
              </div>
            </section>
            <section className="hub-card">
              <h2>已验证的经营规律</h2>
              {[...learned, ...stableRules].map((r, i) => (
                <div key={i} className={'hub-row ' + (learned.length && i === 0 ? 'hub-new' : '')}>
                  <b>
                    {r.title}{' '}
                    {learned.length > 0 && i === 0 && <small className="badge positive">新沉淀</small>}
                  </b>
                  <span>依据 · {r.basis}</span>
                  <span>生效方式 · {r.effect}</span>
                </div>
              ))}
            </section>
          </div>
        ) : tab === 1 ? (
          <div className="hub-pair">
            <section className="hub-card">
              <h2>日常操作记录</h2>
              {feedback.length > 0 && <section aria-label="店主反馈校准记录">
                <h3>店主反馈</h3>
                {feedback.map(row => <div key={row.key} className="hub-row">
                  <b>{row.name} · {row.reason}</b>
                  <small>{feedbackSceneNames[row.scene]} · {time(row.at)}</small>
                  <span>校准动作：{row.calibration}</span>
                </div>)}
              </section>}
              {state.reports.map(memo => <div key={memo.id} className="hub-row">
                <b>{memo.text}</b><small>店主报备 · {memo.expired ? '已到期' : '生效中'} · 至 {new Date(memo.expiresAt).toLocaleDateString('zh-CN')}</small>
                <span>{memo.changes.map(change => {
                  const item = items.find(i => i.id === change.itemId)!;
                  return item.name + ' ' + change.before + ' → ' + change.after + ' ' + item.unit;
                }).join('、')}</span>
              </div>)}
              {!feedback.length && state.activity.length === 0 && (
                <p className="hub-muted">店主改数、修改预算或采纳建议后，会在这里留下记录。</p>
              )}
              {state.activity.filter(e => e.title !== '门店临时报备').map((e) => {
                const promoted = learned.some((r) => r.eventId === e.id);
                const preference = e.kind === 'adjust' && /^(修改数量｜|修改采购总量｜|调整国庆目标预算)/.test(e.title);
                return (
                  <div className="hub-row" key={e.id}>
                    <b>{actionText(e)}</b>
                    <small>
                      {time(e.at)} ·{' '}
                      {promoted
                        ? '已评估沉淀'
                        : preference
                          ? '待评估 · 短期观察中（避免单次误操作带偏画像）'
                          : '已记录'}
                    </small>
                    {preference && !promoted && (
                      <button className="hub-promote" onClick={() => onPromote(e)}>
                        模拟复盘通过 → 沉淀为长期记忆
                      </button>
                    )}
                  </div>
                );
              })}
            </section>
            <section className="hub-card">
              <h2>冷却名单与待评估建议</h2>
              <h3>暂时不再打扰</h3>
              {cooling.map((i) => (
                  <div key={i.id} className="hub-row">
                    <b>{i.name}</b>
                    <small>
                      {state.feedback[i.id]?.reason && state.feedback[i.id].reason + ' · '}
                      {i.scene === 'daily'
                        ? '今天不再打扰'
                        : i.scene === 'holiday' ? '本次备货暂缓' : Math.ceil((state.lines[i.id].expires! - Date.now()) / 86400000) +
                          ' 天内不再打扰'}
                    </small>
                  </div>
                ))}
              {declinedPlans.map(plan => <div className="hub-row" key={plan.id}>
                <b>{campaignItem(plan).name}</b>
                <small>{plan.shops.find(row => row.index === 0)?.declined?.reason || '暂不采纳'} · 至 {plan.end} 暂缓此方案</small>
              </div>)}
              {!cooling.length && !declinedPlans.length && (
                <p className="hub-muted">当前没有冷却中的商品。</p>
              )}
              <h3>活动效果跟进</h3>
              {tracked.map(({ plan, row }) => <div className="hub-row" key={plan.id}>
                <b>{campaignItem(plan).name}</b><small>{campaignStatus(row)}{row.result && ' · 实售 ' + soldUnits(row) + ' 件，库存 ' + row.result.opening + ' → ' + row.result.closing + ' 件'}</small>
              </div>)}
              {queue.length ? (
                queue.map((i) => (
                  <div key={i.id} className="hub-row">
                    <b>{i.name}</b>
                    <small>
                      {i.group === 'clear'
                        ? '促销清库 · 下周跟踪库存与回笼金额'
                        : '新品试卖 · 待复盘实际销量'}
                    </small>
                  </div>
                ))
              ) : !tracked.length && (
                <p className="hub-muted">采纳促销清库或新品试卖建议后，在此跟进效果。</p>
              )}
            </section>
          </div>
        ) : (
          <div className="hub-external">
            {externalCards.map((c, i) => (
              <article className="hub-card" key={c.name}>
                <h2>{c.name}</h2>
                <p>{c.summary}</p>
                <small>
                  {c.source} · {c.frequency}
                </small>
                <p>服务场景 · {c.scenes}</p>
                <button
                  aria-expanded={external === i}
                  className="hub-link"
                  onClick={() => setExternal(external === i ? null : i)}
                >
                  {external === i ? '收起样本' : '查看样本明细'}
                  <ChevronDown size={14} />
                </button>
                {external === i &&
                  c.rows.map((r) => (
                    <div className="hub-row" key={r}>
                      {r}
                    </div>
                  ))}
              </article>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
