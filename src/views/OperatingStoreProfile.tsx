import { ArrowRight, ChartNoAxesCombined, ClipboardList, PackageCheck, Wallet } from 'lucide-react';
import type { ReactNode } from 'react';
import type { selectOperatingStoreProfile } from '../selectors/operations';
import { money, type OperationsPlan } from './OperationsWorkbench';
import './operating-store-profile.css';

type Profile = NonNullable<ReturnType<typeof selectOperatingStoreProfile>>;
const tabs = { overview: '经营概况', stock: '货盘与诊断', purchase: '采购及任务', habits: '经营习惯', history: '活动及历史成效' };
export type StoreProfileTab = keyof typeof tabs;
const segmentLabels = { onboarding: '待建档/待核验', risk: '待跟进风险', active: '经营活跃', dormant: '待唤醒' };
const sourceLabels = { POS: '收银记录', ERP: '库存记录', purchase: '采购记录' };
const planLabels = { draft: '待发布', published: '已发布', withdrawn: '已撤回', running: '执行中', ended: '已结束', expired: '已过期' };
const responseLabels = { unseen: '待查看', viewed: '待决定', accepted: '已采纳', declined: '已拒绝' };
const taskLabels = { pending: '待执行', working: '执行中', completed: '已完成', waiting: '等待前置条件', failed: '未完成', cancelled: '已取消' };
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 });

export default function OperatingStoreProfile({ profile, activeTab, onTab, onBack, onPlan, onAlert, children }: {
  profile: Profile; activeTab: StoreProfileTab; onTab: (tab: StoreProfileTab) => void; onBack: () => void;
  onPlan: (plan: OperationsPlan) => void; onAlert: (alert: Profile['alerts'][number]) => void; children?: ReactNode;
}) {
  const { store, access, segment, summary, dataSources, assortmentComplete, portrait, alerts, habits, activities } = profile;
  const coverage = summary.stockCoverage;
  return <section className="ops-workbench ops-store-profile" aria-label="门店经营档案" data-store-profile={store.storeId}>
    <header className="ops-card ops-profile-header">
      <button type="button" className="button subtle small ops-back" onClick={onBack}>‹ 返回门店列表</button>
      <div className="ops-section-heading"><h2>{store.name}</h2><span className="ops-badge" data-tone={segment === 'active' ? 'success' :
        segment === 'dormant' ? undefined : 'warning'}>{segmentLabels[segment]}</span></div>
      <p className="ops-muted">{store.region} · {store.format} · {store.areaM2} ㎡</p>
    </header>
    <dl className="ops-metrics ops-profile-summary" aria-label="门店经营摘要">
      <div><dt><PackageCheck aria-hidden="true" />库存核验覆盖</dt><dd>{coverage === null ? '—' :
        coverage.assortmentCount === null ? `${coverage.effectiveCount} 款` : `${coverage.effectiveCount}/${coverage.assortmentCount} 款`}</dd>
        <small>{coverage === null ? '货盘未授权' : coverage.assortmentCount ? percent.format(coverage.effectiveCount / coverage.assortmentCount) : '在售总量待确认'}</small></div>
      <div><dt><ClipboardList aria-hidden="true" />待跟进问题</dt><dd>{summary.alertCount === null ? '—' : `${summary.alertCount} 项`}</dd>
        <small>{summary.alertCount === null ? '问题明细未授权' : '授权范围内的待跟进项目'}</small></div>
      <div><dt><Wallet aria-hidden="true" />近 28 天 AI 关联订货额</dt><dd className={summary.purchaseCents === null ? undefined : 'ops-money'}>
        {summary.purchaseCents === null ? '—' : money(summary.purchaseCents)}</dd>
        <small>{summary.purchaseCents === null ? '采购未授权' : '已确认的关联商品行'}</small></div>
      <div><dt><ChartNoAxesCombined aria-hidden="true" />彩华活动</dt><dd>{summary.activityCount === null ? '—' : `${summary.activityCount} 项`}</dd>
        <small>{summary.reviewedCount === null ? '活动明细未授权' : `已复盘 ${summary.reviewedCount} 项`}</small></div>
    </dl>
    <nav className="ops-card ops-profile-tabs" aria-label="门店档案标签">
      {(Object.entries(tabs) as [StoreProfileTab, string][]).map(([tab, label]) =>
        <button type="button" key={tab} aria-pressed={activeTab === tab} onClick={() => onTab(tab)}>{label}</button>)}
    </nav>

    {activeTab === 'overview' && <>
      <div className="ops-overview-grid">
        <section className="ops-card ops-stack"><h3>门店资料与数据健康</h3>
          <dl className="ops-profile-values">
            <div><dt>营业时间</dt><dd>{store.businessHours.opens} 至 {store.businessHours.closes}</dd></div>
            <div><dt>接入数据</dt><dd>{dataSources.map(source => sourceLabels[source]).join('、') || '暂无可见记录'}</dd></div>
            <div><dt>货盘建档</dt><dd>{assortmentComplete === null ? '未授权' : assortmentComplete ? '已建档' : '待完善'}</dd></div>
          </dl>
          <div className="ops-badges" aria-label="门店数据授权">
            {([['ledger', '货盘'], ['operations', '运营'], ['purchase', '采购'], ['onboarding', '建档']] as const).map(([scope, label]) =>
              <span className="ops-badge" key={scope} data-tone={access[scope] ? 'success' : undefined}>{label}{access[scope] ? '已授权' : '未授权'}</span>)}
          </div>
        </section>
        <section className="ops-card ops-stack"><h3>待跟进预警</h3>
          {alerts.length ? <ul className="ops-link-list">{alerts.map(alert => <li key={alert.issueId ?? alert.taskId}>
            <button type="button" data-issue-id={alert.issueId} data-task-id={alert.taskId} onClick={() => onAlert(alert)}>
              <span><strong>{alert.title}</strong><small>{alert.detail}</small></span><ArrowRight />
            </button>
          </li>)}</ul> : <p className="ops-muted">{summary.alertCount === null ? '经营预警未授权。' : '暂无待跟进预警。'}</p>}
        </section>
      </div>
      <section className="ops-card ops-stack" aria-label="近 28 天经营画像">
        <h3>近 28 天经营画像</h3>
        {portrait ? <div className="ops-profile-portrait">
          <div><h4>热销商品</h4>
            {portrait.topSellers?.length ? <ul>{portrait.topSellers.map(row =>
              <li key={row.skuId}>{row.name}<strong>{row.units} {row.retailUnit}</strong></li>)}</ul> :
              <p className="ops-muted">{portrait.topSellers === null ? '销量记录待完善' : '暂无热销商品'}</p>}
            <small className="ops-muted">完整销量记录 {portrait.salesCoverage.total === null ?
              `${portrait.salesCoverage.covered} 款 · 在售总量待确认` : `${portrait.salesCoverage.covered}/${portrait.salesCoverage.total} 款`}</small>
          </div>
          {([['慢销与积压', portrait.slowStock], ['缺货风险', portrait.shortages]] as const).map(([label, rows]) =>
            <div key={label}><h4>{label}</h4>{rows.length ? <ul>{rows.map(row => <li key={row.issueId ?? row.title}>{row.title}</li>)}</ul> :
              <p className="ops-muted">{portrait.salesCoverage.covered ? '暂无相关预警' : '经营记录待完善'}</p>}</div>)}
          <div><h4>顾客需求信号</h4>
            {portrait.demandSignals?.length ? <ul>{portrait.demandSignals.map(row => <li key={row.categoryId}>{row.categoryId}<strong>{row.count} 次</strong></li>)}</ul> :
              <p className="ops-muted">{portrait.demandSignals === null ? '运营数据未授权' : '暂无已确认需求'}</p>}</div>
        </div> : <p className="ops-muted">货盘未授权，无法查看经营画像。</p>}
      </section>
      <section className="ops-card ops-stack"><h3>常用查看</h3><div className="ops-profile-links">
        {([['stock', '查看库存'], ['purchase', '查看订单与待办'], ['habits', '查看生效习惯'], ['history', '查看活动复盘']] as const).map(([tab, label]) =>
          <button type="button" className="button secondary small" key={tab} onClick={() => onTab(tab)}>{label}<ArrowRight size={14} /></button>)}</div>
      </section>
    </>}
    {(activeTab === 'stock' || activeTab === 'purchase') && <div className="ops-card ops-profile-detail">{children}</div>}
    {activeTab === 'habits' && <section className="ops-card ops-stack" aria-label="生效经营习惯">
      <h3>生效经营习惯</h3>
      {habits === null ? <p className="ops-muted">经营习惯未授权。</p> : <>
        <dl className="ops-profile-values ops-profile-habits">
          <div><dt>日常备货天数</dt><dd>{habits.coverageDays === null ? '待确认' : `${habits.coverageDays} 天`}</dd></div>
          {habits.purchaseBudgetCents !== undefined && <div><dt>平时进货预算</dt><dd>{habits.purchaseBudgetCents === null ? '待确认' : money(habits.purchaseBudgetCents)}</dd></div>}
          {habits.trialBudgetCents !== undefined && <div><dt>试卖预算</dt><dd>{habits.trialBudgetCents === null ? '待确认' : money(habits.trialBudgetCents)}</dd></div>}
          {habits.trialCapacity !== undefined && <div><dt>试卖货架空间</dt><dd>{habits.trialCapacity === null ? '待确认' : `${habits.trialCapacity} 件`}</dd></div>}
        </dl>
        {!access.purchase ? <p className="ops-muted">采购习惯未授权。</p> :
          habits.firstTrialMaxPacks == null ? <p className="ops-muted">暂无生效的新品首次试卖箱数习惯。</p> :
            <div className="ops-profile-habit"><h4>新品首次试卖最多 {habits.firstTrialMaxPacks} 箱</h4><p className="ops-muted">用于小批量试卖建议。</p></div>}
      </>}
    </section>}
    {activeTab === 'history' && <section className="ops-card ops-stack" aria-label="门店活动历史">
      <h3>活动及历史成效</h3>
      {activities === null ? <p className="ops-muted">活动及历史成效未授权。</p> :
        !activities.length ? <p className="ops-muted">暂无参与过的彩华活动。</p> :
          activities.map(activity => <article className="ops-profile-activity" key={`${activity.planId}/${activity.revision}`}
            data-profile-plan={activity.planId} data-plan-revision={activity.revision}>
            <header className="ops-section-heading"><h4>{activity.name}</h4><div className="ops-badges">
              <span className="ops-badge">{planLabels[activity.planStatus]}</span>
              <span className="ops-badge" data-tone={activity.responseStatus === 'accepted' ? 'success' : undefined}>
                {responseLabels[activity.responseStatus]}</span>
            </div></header>
            <p className="ops-muted">{activity.start} 至 {activity.end}</p>
            {activity.reason && <p>拒绝原因：{activity.reason}</p>}
            {activity.tasks.map(task => <p key={task.taskId} data-task-id={task.taskId}>
              {task.type === 'trial' ? '试卖任务' : task.type === 'promotion' ? '促销任务' : '执行任务'} · {taskLabels[task.status]}</p>)}
            {activity.evaluations.map(evaluation => <dl className="ops-review-values" key={evaluation.evaluationId}
              data-evaluation-id={evaluation.evaluationId} data-evaluation-status={evaluation.status} aria-label="已确认活动成效">
              {evaluation.trial && <>
                <div><dt>试卖售罄率</dt><dd>{evaluation.trial.sellThrough === null ? '—' : percent.format(evaluation.trial.sellThrough)}</dd></div>
                <div><dt>销售额</dt><dd>{money(evaluation.trial.revenueCents)}</dd></div>
                <div><dt>已售毛利</dt><dd>{money(evaluation.trial.grossProfitCents)}</dd></div>
              </>}
              {evaluation.promotion && <>
                <div><dt>促销销量</dt><dd>{evaluation.promotion.sold} {activity.retailUnit ?? '件'}</dd></div>
                <div><dt>销售额</dt><dd>{money(evaluation.promotion.revenueCents)}</dd></div>
                {evaluation.promotion.grossProfitCents !== undefined && <div><dt>已售毛利</dt><dd>{money(evaluation.promotion.grossProfitCents)}</dd></div>}
              </>}
            </dl>)}
            <button type="button" className="button secondary small ops-start" onClick={() => onPlan(activity)}>查看计划详情<ArrowRight size={14} /></button>
          </article>)}
    </section>}
  </section>;
}
