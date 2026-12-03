import { useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BatteryFull, CalendarDays, ChevronRight, ClipboardCheck, PauseCircle, SendHorizontal, ShoppingBasket, Signal, Sparkles, Sprout, Store, Tags, Wifi, X } from 'lucide-react';
import { canRespondToCampaign, campaignItem, storeCampaigns } from './campaign';
import { inventoryActionLabels, isInventoryActionKind, storeName, type InventoryActionKind, type Page } from './data';
import { Holiday } from './Holiday';
import { HomeHistory } from './HomeHistory';
import { Inventory, InventoryHome } from './Inventory';
import { InventoryActions, InventoryDecisionRecord } from './InventoryActions';
import { PlatformCampaigns } from './PlatformCampaigns';
import { PlatformTrial } from './PlatformTrial';
import type { State } from './state';
import { executionDraft, inventoryDecisions, isAdoptedDecision, mergeInventoryPurchases, saveExecutionDecisions } from './storeInventory';
import { trialPlanItem, visibleTrialPlan } from './trialPlans';
import './mobile.css';

interface MobileProps {
  state: State;
  commit: (state: State) => void;
  page: Page;
  navigate: (page: Page) => void;
  notice: string;
  closeNotice: () => void;
}

const titles: Record<Page, string> = {
  today: '今日经营', 'inventory-scope': '选择盘点范围', inventory: '现场盘点', 'inventory-review': '复核盘点结果',
  'inventory-decision-review': '核对执行清单', 'platform-campaigns': '彩华促销活动', 'platform-trial': '彩华新品试卖',
  holiday: '节日备货扩展', ...inventoryActionLabels,
};
const actionTiles = [
  { kind: 'replenish', color: 'daily', icon: ShoppingBasket }, { kind: 'pause', color: 'pause', icon: PauseCircle },
  { kind: 'clear', color: 'clear', icon: Tags }, { kind: 'introduce', color: 'introduce', icon: Sprout },
] as const;
const questions = ['今天补什么', '哪些货卖不动', '临期怎么处理', '适合试卖什么'];

export default function Mobile({ state, commit, page, navigate, notice, closeNotice }: MobileProps) {
  const [question, setQuestion] = useState('');
  const [asked, setAsked] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [reviewReturn, setReviewReturn] = useState<Page>('today');
  const [reviewRecordId, setReviewRecordId] = useState<string>();
  const phoneScroll = useRef<HTMLDivElement>(null);
  const inventory = state.inventory;
  const today = page === 'today';
  const now = new Date();
  const dateText = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })
    .formatToParts(now).map(part => part.type === 'weekday' ? ' ' + part.value : part.value).join('');
  const hour = now.getHours();
  const greeting = hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
  const ask = (value: string) => {
    if (value.trim()) { setAsked(value.trim()); setQuestion(''); }
  };
  const savedInventory = state.inventoryHistory.find(record => record.id === inventory?.id && record.savedAt !== undefined);
  const currentAdvice = today && inventory?.countedAt ? savedInventory?.decisions.filter(row => row.purchaseSource !== 'holiday') ?? inventoryDecisions(state, inventory) : [];
  const hasDecisions = currentAdvice.some(isAdoptedDecision);
  const draft = executionDraft(state);
  const hasDraft = draft.decisions.some(isAdoptedDecision);
  const reviewRecord = state.inventoryHistory.find(record => record.id === reviewRecordId && record.savedAt !== undefined);
  const platformActivities = today ? storeCampaigns(state) : [];
  const pendingActivities = platformActivities.filter(({ row }) => canRespondToCampaign(row));
  const firstPlatform = pendingActivities[0] ?? platformActivities[0];
  const platformTrial = visibleTrialPlan(state);
  const openReview = (recordId?: string) => {
    setReviewReturn(page);
    setReviewRecordId(recordId);
    navigate('inventory-decision-review');
  };
  const answerKind = /上新|新品|试卖/.test(asked) ? 'introduce' : /清货|促销|临期/.test(asked) ? 'clear' :
    /卖不动|慢销|暂停/.test(asked) ? 'pause' : /进货|补货|缺货|今天[进补]|补.+货|冰红茶/.test(asked) ? 'replenish' : undefined;
  const answerAdvice = currentAdvice.filter(item => item.kind === answerKind && (!/冰红茶/.test(asked) || item.name.includes('冰红茶'))).slice(0, 2);
  const answer = inventory?.countedAt ? {
    title: answerAdvice.length ? '根据本次盘点的建议' : answerKind ? '本次盘点暂无这类建议' : '可以问本次盘点的经营建议',
    summary: answerAdvice.length ? answerAdvice.map(item => `${item.name} ${item.proposal}。${item.evidence}`).join(' ') :
      answerKind ? '可以查看盘点结果，补核还没确认的商品。' : '试试问今天补什么、哪些货卖不动、临期怎么处理，或适合试卖什么。',
    link: answerKind ? `查看${inventoryActionLabels[answerKind]}` : '返回首页',
  } : {
    title: '先核实店内库存', summary: '先盘点商品的货架和后仓，再根据实盘判断补货和货架调整。', link: inventory ? '继续盘点' : '开始盘点',
  };
  const title = page === 'inventory' && inventory?.countedAt ? titles['inventory-review'] : page === 'inventory-decision-review' && reviewRecord ? '执行清单' : titles[page];

  return <div className={today ? 'phone phone-today' : 'phone phone-' + page}>
    <div className="system-bar"><b>9:41</b><span><Signal size={14} /><Wifi size={14} /><BatteryFull size={19} /></span></div>
    {today ? <header className="mobile-home-heading">
      <div className="home-greeting">
        <h1>{greeting}，欢迎回店</h1>
        <p><Store size={14} aria-hidden="true" />{storeName}<span className="home-date"><span aria-hidden="true">| </span>{dateText}</span></p>
      </div>
    </header> : <div className="phone-top">
      {page === 'inventory' && !inventory?.countedAt ?
        <button className="button subtle small back" onClick={() => navigate('inventory-scope')}><ArrowLeft size={17} />重选范围</button> :
      <button className="icon-button back" aria-label="返回今日经营" onClick={() => navigate('today')}><ArrowLeft size={19} /></button>}
      <strong>{title}</strong>
    </div>}
    <div className="phone-scroll" key={page} ref={phoneScroll}>
      {today && <>
        <InventoryHome state={state} commit={commit} navigate={navigate} onHistory={() => setHistoryOpen(true)}
          canStartNew={!!inventory?.countedAt && (!!savedInventory || !hasDecisions)} />
        {inventory?.countedAt && <section className="inventory-home-actions" aria-label="经营动作">
          <div className="phone-section-title"><h2>经营动作</h2></div>
          <div className="shelf-action-grid">{actionTiles.map(({ kind, color, icon: Icon }) => {
            const rows = currentAdvice.filter(row => row.kind === kind);
            const waiting = rows.filter(row => !row.status).length;
            return <button key={kind} className={`shelf-action shelf-${color}`} aria-label={inventoryActionLabels[kind]} onClick={() => navigate(kind)}>
              <span className="shelf-action-head"><Icon size={17} /><strong>{inventoryActionLabels[kind]}</strong><ChevronRight size={14} /></span>
              <span className="shelf-action-count">{kind === 'clear' && pendingActivities.length ? `${pendingActivities.length} 项平台活动待回应` :
                kind === 'clear' && platformActivities.length && !rows.length ? `${platformActivities.length} 项平台活动` :
                kind === 'introduce' && platformTrial ? '含彩华新品计划' :
                savedInventory ? (rows.length ? `${rows.length} 条记录` : '暂无记录') :
                waiting ? `${waiting} 条待处理` : rows.length ? '本类已处理' : '暂无建议'}</span>
            </button>;
          })}</div>
          {(hasDraft || savedInventory?.decisions.some(isAdoptedDecision)) && <button className="button secondary inventory-overview-link"
            onClick={() => openReview(hasDraft ? undefined : savedInventory?.id)}>查看执行清单<ChevronRight size={15} /></button>}
        </section>}
        {!inventory?.countedAt && hasDraft && <div className="inventory-home-actions">
          <button className="button secondary inventory-overview-link" onClick={() => openReview()}>查看执行清单<ChevronRight size={15} /></button>
        </div>}
        {firstPlatform && <section className="platform-campaign-notice" aria-label="平台活动提醒">
          <button className="shelf-holiday" aria-label="查看彩华促销活动" onClick={() => navigate(inventory?.countedAt ? 'clear' : 'platform-campaigns')}>
            <Tags size={18} /><span><strong>彩华促销活动</strong><small>{campaignItem(firstPlatform.plan).name} · {pendingActivities.length ? `${pendingActivities.length} 项待回应` : '查看门店反馈'}</small></span><ChevronRight size={16} />
          </button>
        </section>}
        {platformTrial && <section className="platform-campaign-notice" aria-label="新品试卖提醒">
          <button className="shelf-holiday" aria-label="查看彩华新品试卖" onClick={() => navigate(inventory?.countedAt ? 'introduce' : 'platform-trial')}>
            <Sprout size={18} /><span><strong>彩华新品试卖</strong><small>{trialPlanItem(platformTrial).name}</small></span><ChevronRight size={16} />
          </button>
        </section>}
        <section className="mobile-ask" aria-label="可以问我">
          <h2><Sparkles size={19} />可以问我</h2>
          <div className="mobile-ask-shortcuts">{questions.map(value => <button key={value} onClick={() => ask(value)}>{value}</button>)}</div>
          <form onSubmit={event => { event.preventDefault(); ask(question); }}>
            <input aria-label="问问经营助手" placeholder="问问经营助手…" value={question} onChange={event => setQuestion(event.target.value)} />
            <button type="submit" aria-label="发送问题" disabled={!question.trim()}><SendHorizontal size={17} /></button>
          </form>
        </section>
        <section className="holiday-extension" aria-label="节日经营扩展">
          <button className="shelf-holiday" onClick={() => navigate('holiday')}>
            <CalendarDays size={18} /><span><strong>节日备货扩展</strong><small>国庆 7 天 · 预算与选品测算</small></span><ChevronRight size={16} />
          </button>
        </section>
      </>}
      {(page === 'inventory-scope' || page === 'inventory' || page === 'inventory-review') && <Inventory state={state} commit={commit} navigate={navigate}
        choosingScope={page === 'inventory-scope'} reviewing={page === 'inventory-review'} />}
      {isInventoryActionKind(page) && <InventoryActions state={state} commit={commit} page={page} onReview={openReview} />}
      {page === 'inventory-decision-review' && <section className="inventory-work" aria-label="本次执行清单">
        {reviewRecord || hasDraft ? <InventoryDecisionRecord snapshot={reviewRecord ?? draft}
          draftPurchases={reviewRecord ? undefined : mergeInventoryPurchases(draft.decisions, state.purchaseQuantityOverrides)}
          updateFinalQuantity={reviewRecord ? undefined : (line, quantity) => commit({ ...state, purchaseQuantityOverrides: {
            ...state.purchaseQuantityOverrides, [line.skuId]: { signature: line.signature, quantity },
          } })} /> : <p className="inventory-card muted">暂无待核对的执行项目。</p>}
        {!reviewRecord && hasDraft && <div className="inventory-actions">
          <button className="button secondary" onClick={() => navigate(reviewReturn)}>返回调整</button>
          <button className="button primary" onClick={() => {
            const next = saveExecutionDecisions(state);
            if (next === state) return;
            commit(next);
            setReviewRecordId(next.inventoryHistory[0].id);
            phoneScroll.current?.scrollTo({ top: 0 });
          }}>保存执行清单<ArrowRight size={16} /></button>
        </div>}
      </section>}
      {page === 'platform-campaigns' && <div className="inventory-work"><PlatformCampaigns state={state} commit={commit} />
        {!storeCampaigns(state).length && <p className="inventory-card muted">本店暂无有效的彩华促销活动。</p>}</div>}
      {page === 'platform-trial' && <div className="inventory-work">
        {platformTrial ? <PlatformTrial plan={platformTrial} state={state} commit={commit} onRecord={() => openReview(platformTrial.response?.recordId)} /> :
          <p className="inventory-card muted">本店暂无有效的彩华试卖计划。</p>}
        {platformTrial?.response?.choice === 'selected' && <div className="inventory-actions">
          <button className="button primary" onClick={() => openReview()}>查看执行清单<ArrowRight size={16} /></button></div>}
      </div>}
      {page === 'holiday' && <Holiday state={state} commit={commit} onReview={() => openReview()} />}
    </div>
    {today && historyOpen && <HomeHistory state={state} onClose={() => {
      setHistoryOpen(false);
      phoneScroll.current?.querySelector<HTMLButtonElement>('.home-history')?.focus();
    }} />}
    {today && asked && <div className="mobile-answer-scrim" onClick={() => setAsked('')}
      onKeyDown={event => { if (event.key === 'Escape') setAsked(''); }}>
      <section className="mobile-answer" role="dialog" aria-modal="true" aria-label="经营助手回复" onClick={event => event.stopPropagation()}>
        <header><span><Sparkles size={16} />经营助手</span><button autoFocus aria-label="关闭回复" className="icon-button" onClick={() => setAsked('')}><X size={18} /></button></header>
        <p className="mobile-answer-question">{asked}</p><h3>{answer.title}</h3><p>{answer.summary}</p>
        <button className="button primary" onClick={() => {
          setAsked('');
          if (inventory?.countedAt) navigate(answerKind ?? 'today');
          else navigate(inventory ? 'inventory' : 'inventory-scope');
        }}>{answer.link}<ArrowRight size={16} /></button>
      </section>
    </div>}
    {notice && <div className="toast" role="status"><ClipboardCheck size={17} /><span>{notice}</span>
      <button aria-label="关闭提示" onClick={closeNotice}><X size={17} /></button>
    </div>}
    <div className="home-indicator"><span /></div>
  </div>;
}
