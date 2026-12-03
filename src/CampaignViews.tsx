import { useState } from 'react';
import { CheckCheck, ChevronRight, ClipboardList, Download, Tags } from 'lucide-react';
import { money, stores } from './data';
import type { State } from './state';
import { campaignItem, campaignStatus, dayString, displayReplacement, importCampaignSales, setCampaignChoice, soldUnits, updateCampaignStore, type Campaign, type CampaignStore } from './campaign';
import './campaign.css';

type Shared = { state: State; commit: (next: State) => void };
interface CampaignFeedback {
  onReject: (planId: string, shop: number, name: string, manual: boolean, reason?: string) => void;
  onRestore: (planId: string, shop: number) => void;
}
const threeDays = 3 * 86400000;

function CampaignCard({ state, commit, plan, row, onReject, onRestore }: Shared & Partial<CampaignFeedback> & { plan: Campaign; row: CampaignStore }) {
  const [showStaff, setShowStaff] = useState(false);
  const [showReplay, setShowReplay] = useState(false);
  const item = campaignItem(plan);
  const replacement = displayReplacement(state, plan, row);
  const change = (update: Partial<CampaignStore>) => commit(updateCampaignStore(state, plan.id, row.index, update));
  const choose = (choice: 'adopt' | 'restore') => {
    commit(setCampaignChoice(state, [plan.id], choice, '', row.index));
  };
  const expired = dayString() > plan.end;
  const canDisplay = dayString() >= plan.start && !expired;
  const checkDue = !!row.adoptedAt && Date.now() - row.adoptedAt >= threeDays;
  const downloadCard = () => {
    const text = ['店员执行卡', stores[row.index].name, item.name + ' · ' + item.spec, '贴签价 ' + money(plan.price) + '/件',
      '陈列要求 ' + plan.placement, '有效期 ' + plan.start + ' 至 ' + plan.end, '核对货架价签、商品和摆放位置，完成后向店主确认。'].join('\r\n');
    const url = URL.createObjectURL(new Blob(['\uFEFF' + text], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = item.name + '-店员执行卡.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <article className={'campaign-card' + (row.declined ? ' is-declined' : '')}>
    <header><strong>{item.name}</strong><span className={'badge ' + (row.declined || replacement ? 'neutral' : row.executedAt ? 'positive' : 'warm')}>{replacement && !row.executedAt ? '原确认方案' : campaignStatus(row)}</span></header>
    <small>{plan.source}{plan.version && plan.version > 1 ? ' · 修订版 ' + plan.version : ''}{plan.supersededBy ? ' · 历史版本' : ''} · {plan.start.slice(5)} 至 {plan.end.slice(5)}</small>
    {row.seenAt ? <>
      <p>贴签价 <b>{money(plan.price)}/件</b> · {plan.placement}</p>
      {row.removeOnSave ? <div className="campaign-actions"><span>已从草稿移出，重新确认清单后取消采纳。</span>
        <button className="button secondary small" onClick={() => change({ removeOnSave: undefined })}>撤销移出</button></div>
        : replacement && !row.executedAt ? <p>本店已确认新价签 {money(replacement.price)}/件，按新方案摆货。</p>
        : plan.supersededBy && !row.adoptedAt ? <p>方案已修订，原决定保留在历史记录中。</p> : row.declined ? <div className="campaign-actions">
        {!expired && onReject ? <button type="button" className="feedback-edit" data-filled={!!row.declined.reason} onClick={() => onReject(plan.id, row.index, item.name, true, row.declined?.reason)}>
          {row.declined.reason ? '原因：' + row.declined.reason : '补充原因'}</button> : <span>{row.declined.reason}</span>}
        {!expired && onRestore && <button className="button secondary small" onClick={() => onRestore(plan.id, row.index)}>恢复</button>}</div>
        : row.preparation ? <div className="campaign-actions">
          <span>{row.preparation === 'selected' ? '确认选择后，可生成货盘调整清单。' : '已进入货盘调整清单，待确认执行清单。'}</span>
          {row.preparation === 'selected' && <button className="button secondary small" onClick={() => choose('restore')}>撤销采纳</button>}</div>
        : !row.adoptedAt ? <>
          {expired ? <p>活动已结束</p> : <div className="campaign-actions">
            {onReject && <button className="button secondary small" onClick={() => onReject(plan.id, row.index, item.name, false)}>暂不采纳</button>}
            <button className="button primary small" onClick={() => choose('adopt')}>采纳活动</button></div>}
        </> : <>
          {!row.executedAt && <p>{expired ? '活动已结束，门店未确认摆货。' : !canDisplay ? plan.start + ' 起可确认摆货。' : checkDue ? '已采纳三天，请核实价签和摆放位置。' : '待店员核对价签、摆放商品。'}</p>}
          {row.executedAt && <p><CheckCheck size={14} /> {new Date(row.executedAt).toLocaleDateString('zh-CN')} 已确认贴签、摆货</p>}
          {!row.result && <div className="campaign-actions">
            {!replacement && <button className="button secondary small" aria-expanded={showStaff} onClick={() => setShowStaff(!showStaff)}><ClipboardList size={14} />店员执行卡</button>}
            {!row.executedAt && canDisplay && <button className="button primary small" onClick={() => change({ executedAt: Date.now() })}>已贴签、已摆好</button>}
            {row.executedAt && <button className="button primary small" aria-expanded={showReplay} onClick={() => setShowReplay(!showReplay)}>回看活动销量</button>}
          </div>}
          {showStaff && !replacement && <div className="campaign-staff"><strong>店员执行卡 · {item.name}</strong><p>贴签价 {money(plan.price)}/件</p><p>{plan.placement}</p>
            <p>核对商品、价签和摆放位置，完成后告知店主。</p><button className="button secondary small" onClick={downloadCard}><Download size={13} />保存给店员</button></div>}
          {showReplay && !row.result && <div className="campaign-replay"><b>回放活动前三天 · 演示销售记录</b><p>按活动实际天数载入收银记录和期末库存。</p>
            <div className="campaign-actions"><button className="button primary small" onClick={() => commit(importCampaignSales(state, plan, row, false))}>载入销量增长样例</button>
            <button className="button secondary small" onClick={() => commit(importCampaignSales(state, plan, row, true))}>载入销量持平样例</button></div></div>}
          {row.result && <><CampaignResult plan={plan} row={row} />
            {soldUnits(row) <= row.result.priorSold && (row.recheckedAt ? <small>门店已复查售价和陈列</small> :
              <button className="button secondary small" onClick={() => change({ recheckedAt: Date.now() })}>已复查售价和陈列</button>)}</>}
        </>}
    </> : <button className="button secondary small" onClick={() => change({ seenAt: Date.now() })}>查看活动方案<ChevronRight size={14} /></button>}
  </article>;
}

export function CampaignResult({ plan, row }: { plan: Campaign; row: CampaignStore }) {
  if (!row.result) return null;
  const result = row.result;
  const sold = soldUnits(row);
  return <div className="campaign-result"><b>{result.dailySold.length} 天销售复盘 · 演示回放</b>
    <p>活动前同期 {result.priorSold} 件 → 活动期 {sold} 件，实收 {money(sold * plan.price)}。</p>
    <p>每日售出 {result.dailySold.join(' / ')} 件 · 库存 {result.opening} → {result.closing} 件</p>
    {sold <= result.priorSold && <strong>销量尚未改善，建议复看贴签价和陈列位置。</strong>}</div>;
}

export function CampaignInbox({ state, commit, onReject, onRestore, shop, setShop, skipped = false }: Shared & CampaignFeedback & {
  shop: number; setShop: (shop: number) => void; skipped?: boolean;
}) {
  const plans = state.campaignBook.plans;
  if (!plans.length) return null;
  const recipients = [...new Set([0, ...plans.flatMap(plan => plan.shops.map(row => row.index))])];
  const cards = plans.flatMap(plan => plan.shops.filter(row => row.index === shop && !!row.declined === skipped &&
    (!plan.supersededBy || row.adoptedAt || row.declined)).map(row => ({ plan, row })));
  if (skipped && !cards.length) return null;
  const title = skipped ? '暂不采纳的门店活动' : '门店促销活动';
  return <section className="campaign-mobile" aria-label={title}>
    <div className="campaign-title"><h3><Tags size={16} />{title}</h3>
    {!skipped && recipients.length > 1 && <label>体验门店<select aria-label="切换活动体验门店" value={shop} onChange={e => setShop(Number(e.target.value))}>
      {recipients.map(index => <option key={index} value={index}>{stores[index].name}</option>)}</select></label>}</div>
    {cards.map(({ plan, row }) => <CampaignCard key={plan.id + '-' + shop} state={state} commit={commit} plan={plan} row={row} onReject={onReject} onRestore={onRestore} />)}
    {!cards.length && <p>当前门店暂无待查看的活动。</p>}
  </section>;
}

export function CampaignExecution({ state, commit }: Shared) {
  const adopted = state.campaignBook.plans.flatMap(plan => plan.shops.filter(row => row.index === 0 && row.adoptedAt).map(row => ({ plan, row })));
  if (!adopted.length) return null;
  return <section className="campaign-mobile" aria-label="已采纳活动执行"><h3><ClipboardList size={16} />促销执行与复盘</h3>
    {adopted.map(({ plan, row }) => <CampaignCard key={plan.id} state={state} commit={commit} plan={plan} row={row} />)}</section>;
}

export function homeCampaignTasks(state: State) {
  return state.campaignBook.plans.flatMap(plan => plan.shops.filter(row => row.index === 0 && !row.declined && !row.removeOnSave && (!plan.supersededBy || row.adoptedAt) &&
    (row.executedAt || !displayReplacement(state, plan, row)) &&
    (!row.result || (!row.recheckedAt && soldUnits(row) <= row.result.priorSold)) && (dayString() <= plan.end || row.executedAt)).map(row => ({ plan, row })));
}

export function CampaignTasks({ tasks, openCampaigns }: { tasks: ReturnType<typeof homeCampaignTasks>; openCampaigns: () => void }) {
  if (!tasks.length) return null;
  const { plan, row } = tasks[0];
  const action = row.result ? '销量未改善，复看售价和陈列' : row.executedAt ? '已摆货，回看活动销量' :
    row.adoptedAt ? (Date.now() - row.adoptedAt >= threeDays ? '已采纳三天，核实是否摆货' : '待确认贴签、摆货') :
    row.preparation === 'selected' ? '待生成货盘调整清单' : row.preparation === 'draft' ? '待确认执行清单' : '收到彩华促销方案';
  return <button className="campaign-task" onClick={openCampaigns}><Tags size={18} /><span><b>{campaignItem(plan).name} · {action}</b>
    <small>促销待办 {tasks.length} 项</small></span><ChevronRight size={16} /></button>;
}
