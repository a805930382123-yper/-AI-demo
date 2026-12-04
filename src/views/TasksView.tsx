import { useState } from 'react';
import { ArrowLeft, ClipboardCheck, ClipboardList } from 'lucide-react';
import type { BusinessState, SkuId, Task } from '../domain/types';
import type { DecisionTarget } from './DecisionView';
import type { Run } from './InventoryView';
import type { StoreFacts } from './LedgerView';
import { Alert, Badge, Empty, RowButton, formatDate, formatQuantity, newCommandId } from './shared';

const labels: Record<Task['type'], string> = {
  verify: '核验库存', replenish: '日常采购', shelf_transfer: '店内补架', pause: '暂停进货', expiry: '核对效期',
  trial: '新品试卖', seasonal: '节日采购', campaign: '活动执行', receiving: '采购履约', follow_up: '待复核',
};
const states: Record<Task['status'], string> = {
  pending: '待执行', active: '执行中', complete: '已完成', waiting: '待跟进', failed: '需处理', cancelled: '已取消',
};
type Filter = 'active' | 'follow_up' | 'history' | 'all';
const closedStates: Task['status'][] = ['complete', 'failed', 'cancelled'];
const procurement: Task['type'][] = ['replenish', 'seasonal', 'receiving'];

function taskLabel(task: Task, state: BusinessState): string {
  return task.skuId ? `${state.products[task.skuId]?.name ?? task.skuId} · ${labels[task.type]}` : labels[task.type];
}

function TaskDetail({ task, state, facts, run, onBack, onOpen, onCount }: {
  task: Task; state: BusinessState; facts: StoreFacts; run?: Run; onBack: () => void; onOpen: (next: DecisionTarget) => void;
  onCount: (skuId: SkuId) => void;
}) {
  const [quantity, setQuantity] = useState(task.units === undefined ? '' : String(task.units));
  const [note, setNote] = useState('');
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const linked = facts.data.recommendations.find(rec => task.recommendationIds.includes(rec.id));
  const product = task.skuId ? state.products[task.skuId] : undefined;
  const isShelf = task.type === 'shelf_transfer';
  const isProcurement = procurement.includes(task.type) || task.type === 'trial' && Boolean(task.cartId);
  const isVerification = task.type === 'verify' && task.skuId !== undefined;
  const canComplete = !closedStates.includes(task.status) && !isProcurement && task.type !== 'verify' && task.type !== 'trial' && task.type !== 'campaign';
  const isFollowUp = task.type === 'follow_up';
  const due = Date.parse(state.clock.now) >= Date.parse(task.dueAt);
  const locations = facts.data.locations;
  const from = locations.find(location => location.id === (task.fromLocationId ?? linked?.payload.fromLocationId));
  const to = locations.find(location => location.id === (task.locationId ?? linked?.payload.locationId));
  const outcomes = state.events.filter(event => task.resultRefs.includes(event.id));

  const complete = () => {
    if (!run) return;
    if (isShelf && (!/^\d+$/u.test(quantity) || !Number.isSafeInteger(Number(quantity)) || Number(quantity) <= 0)) {
      setNotice({ text: '请填写正整数补架数量。', error: true });
      return;
    }
    const taskId = task.id;
    const storeId = task.storeId;
    const result = isShelf
      ? run({ type: 'complete_shelf_transfer', id: newCommandId('shelf-transfer'), taskId, storeId, units: Number(quantity) })
      : run({ type: 'complete_task', id: newCommandId('task-complete'), taskId, storeId, note: note.trim() || undefined });
    setNotice(result.ok ? { text: isShelf ? '补架已登记，货架和后仓实数已更新。' : '任务结果已登记。' } : { text: result.error, error: true });
  };
  return <div className="demo-stack">
    <div><button type="button" className="demo-button plain compact" onClick={onBack}><ArrowLeft size={16} /> 返回任务列表</button></div>
    <section className="demo-card demo-stack" aria-label="任务详情">
      <div className="demo-heading"><h2>{taskLabel(task, state)}</h2><Badge tone={closedStates.includes(task.status) ? 'neutral' : ''}>{states[task.status]}</Badge></div>
      <span className="demo-data-id">{task.id}</span>
      <dl className="demo-data-list">
        <div><dt>创建时间</dt><dd>{formatDate(task.createdAt)}</dd></div>
        <div><dt>截止时间</dt><dd>{formatDate(task.dueAt)}</dd></div>
        {task.completedAt && <div><dt>完成时间</dt><dd>{formatDate(task.completedAt)}</dd></div>}
        {task.units !== undefined && <div><dt>任务数量</dt><dd>{formatQuantity(task.units, product?.retailUnit)}</dd></div>}
        {isShelf && <><div><dt>补架来源</dt><dd>{from?.name ?? '后仓'}</dd></div><div><dt>目标位置</dt><dd>{to?.name ?? '货架'}</dd></div></>}
        {task.resultRefs.length > 0 && <div><dt>业务记录</dt><dd className="demo-data-id">{task.resultRefs.join('、')}</dd></div>}
      </dl>
      {outcomes.filter(event => typeof event.payload.note === 'string').map(event => <p key={event.id}>{String(event.payload.note)}</p>)}
      {outcomes.filter(event => event.type === 'shelf_transfer_completed' && typeof event.payload.units === 'number').map(event => <p key={event.id}>
        实际补架 {formatQuantity(Number(event.payload.units), product?.retailUnit)} · {to?.name ?? '货架'} {formatQuantity(Number(event.payload.toAfter), product?.retailUnit)}
        {' · '}{from?.name ?? '后仓'} {formatQuantity(Number(event.payload.fromAfter), product?.retailUnit)}
      </p>)}
      {linked && <div><button type="button" className="demo-button compact" onClick={() => onOpen({ recommendationId: linked.id, type: linked.type })}>查看关联建议</button></div>}
      {notice && <Alert error={notice.error}>{notice.text}</Alert>}
    </section>
    {canComplete && run && <section className="demo-card demo-stack">
      <div className="demo-heading"><h2><ClipboardCheck size={16} /> 确认执行结果</h2></div>
      {isFollowUp && !due ? <p>进入复核日期后，可登记观察与后续动作。</p> : <>
        {task.status === 'pending' && !isShelf && <div><button type="button" className="demo-button compact" onClick={() => {
          const result = run({ type: 'start_task', id: newCommandId('task-start'), taskId: task.id, storeId: task.storeId });
          setNotice(result.ok ? { text: '任务已开始。' } : { text: result.error, error: true });
        }}>开始执行</button></div>}
        {isShelf ? <label className="demo-field">实际补架数量（{product?.retailUnit ?? '件'}）
          <input className="demo-input" inputMode="numeric" value={quantity} onChange={event => setQuantity(event.currentTarget.value)} />
        </label> : <label className="demo-field">执行与复核记录（可选）
          <textarea className="demo-textarea" value={note} onChange={event => setNote(event.currentTarget.value)} />
        </label>}
        <div><button type="button" className="demo-button primary" onClick={complete}>{isShelf ? '确认已补架' : '登记任务完成'}</button></div>
      </>}
    </section>}
    {isVerification && run && !closedStates.includes(task.status) && <div><button type="button" className="demo-button primary" onClick={() => onCount(task.skuId!)}>去盘点核验</button></div>}
    {isProcurement && <div><button type="button" className="demo-button compact" onClick={() => onOpen(task.orderId ? { tab: 'orders', orderId: task.orderId } : { tab: 'carts' })}>{task.orderId ? '查看关联订单' : '查看关联草稿'}</button></div>}
    {run && (task.type === 'trial' || task.type === 'campaign') && <div><button type="button" className="demo-button compact" onClick={() => onOpen({ tab: 'plans' })}>查看活动执行</button></div>}
  </div>;
}

export function TasksView({ state, facts, initialTaskId, run, onOpen, onCount }: {
  state: BusinessState; facts: StoreFacts; initialTaskId?: string; run?: Run; onOpen: (target: DecisionTarget) => void;
  onCount: (skuId: SkuId) => void;
}) {
  const [selectedId, setSelectedId] = useState(initialTaskId);
  const [filter, setFilter] = useState<Filter>('all');
  const tasks = facts.data.tasks;
  const selected = tasks.find(task => task.id === selectedId);
  if (selected) return <TaskDetail key={selected.id} task={selected} state={state} facts={facts} run={run} onBack={() => setSelectedId(undefined)} onOpen={onOpen} onCount={onCount} />;
  const visible = [...tasks].reverse().filter(task => filter === 'all' ||
    (filter === 'history' ? closedStates.includes(task.status) : !closedStates.includes(task.status) &&
      (filter === 'follow_up' ? task.type === 'follow_up' : task.type !== 'follow_up')));
  return <section className="demo-card demo-stack">
    <div className="demo-heading"><h2><ClipboardList size={17} /> 执行任务</h2><Badge tone="neutral">{visible.length} 项</Badge></div>
    <label className="demo-field">任务筛选
      <select className="demo-select" value={filter} onChange={event => setFilter(event.currentTarget.value as Filter)}>
        <option value="all">全部任务</option><option value="active">待执行 / 执行中</option>
        <option value="follow_up">待复核 / 跟进</option><option value="history">历史任务</option>
      </select>
    </label>
    {visible.length === 0 ? <Empty>当前筛选条件下没有任务。</Empty> : <ul className="demo-row-list">
      {visible.map(task => <li key={task.id}><RowButton title={taskLabel(task, state)} detail={`截止 ${formatDate(task.dueAt)}`}
        right={<Badge tone={closedStates.includes(task.status) ? 'neutral' : ''}>{states[task.status]}</Badge>}
        onClick={() => setSelectedId(task.id)} /></li>)}
    </ul>}
  </section>;
}
