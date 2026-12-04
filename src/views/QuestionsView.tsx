import { useState } from 'react';
import { MessageCircle, Send } from 'lucide-react';
import type { BusinessState, LocationId, StoreId } from '../domain/types';
import { answerQuestion } from '../domain/questions';
import type { Run } from './InventoryView';
import { Alert, formatDate, formatQuantity, newCommandId } from './shared';

type Answer = ReturnType<typeof answerQuestion>;
const shortcuts = ['查看日常补货建议', '为什么建议补货', '看一下常温饮料区诊断', '报备外部采购', '补架反馈'];
const actionLabels = { daily: '查看补货建议', diagnosis: '进入经营诊断', ledger: '查看货盘', tasks: '打开执行任务' };

export function QuestionsView({ state, storeId, run, onRead, onExternal }: {
  state: BusinessState; storeId: StoreId; run: Run;
  onRead: (action: NonNullable<Answer['action']>, locationId?: LocationId) => void; onExternal: () => void;
}) {
  const [text, setText] = useState('');
  const [answer, setAnswer] = useState<{ question: string; data: Answer; revision: number }>();
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [applied, setApplied] = useState(false);
  const ask = (question: string) => {
    if (!question.trim()) return;
    setText(question);
    setAnswer({ question, data: answerQuestion(state, storeId, question.trim()), revision: state.revision });
    setNotice(undefined);
    setApplied(false);
  };

  const preview = answer?.data.preview;
  const apply = () => {
    if (!preview || !answer || applied) return;
    if (answer.revision !== state.revision) {
      setNotice({ text: '经营数据已有更新，请重新提问并核对最新预览。', error: true });
      return;
    }
    const result = preview.type === 'external_purchase'
      ? run({ type: 'report_external_purchase', id: newCommandId('ask-external'), storeId, skuId: preview.skuId,
        units: preview.units, arrived: preview.arrived, expectedAt: preview.expectedAt })
      : run({ type: 'complete_shelf_transfer', id: newCommandId('ask-shelf'), storeId, taskId: preview.taskId, units: preview.units });
    setNotice(result.ok
      ? { text: preview.type === 'external_purchase' ? '报备已录入。请在外部采购中核对并确认。' : '补架已确认，位置库存和任务已更新。' }
      : { text: result.error, error: true });
    if (result.ok) setApplied(true);
  };
  return <section className="demo-card demo-stack" aria-label="经营问答">
    <div className="demo-heading"><h2><MessageCircle size={17} /> 经营问答</h2></div>
    <div className="demo-actions">
      {shortcuts.map(question => <button type="button" className="demo-button compact" key={question} onClick={() => ask(question)}>{question}</button>)}
    </div>
    <form className="demo-inline-form" onSubmit={event => { event.preventDefault(); ask(text); }}>
      <label className="demo-field">向助手提问
        <input value={text} onChange={event => setText(event.currentTarget.value)} className="demo-input" placeholder="例如：饮用水外采12瓶已到货" />
      </label>
      <button type="submit" className="demo-button compact primary" aria-label="发送经营问题" disabled={!text.trim()}><Send size={15} />发送</button>
    </form>
    {answer && <section className="demo-stack demo-disclosure" aria-label="问答结果">
      <span className="demo-muted">{answer.question}</span>
      <p>{answer.data.message}</p>
      {answer.data.action && <div><button type="button" className="demo-button compact" onClick={() => onRead(answer.data.action!, answer.data.locationId)}>{actionLabels[answer.data.action]}</button></div>}
      {preview && !applied && <div className="demo-stack">
        {preview.type === 'external_purchase' && <p>{state.products[preview.skuId].name} · {formatQuantity(preview.units, state.products[preview.skuId].retailUnit)} · {preview.arrived ? '已到货' : `预计到货 ${formatDate(preview.expectedAt)}`}</p>}
        <div className="demo-actions">
          <button type="button" className="demo-button primary" onClick={apply}>{preview.type === 'external_purchase' ? '确认录入报备' : '确认执行补架'}</button>
          <button type="button" className="demo-button compact" onClick={() => setAnswer(undefined)}>取消预览</button>
        </div>
      </div>}
      {notice && <Alert error={notice.error}>{notice.text}</Alert>}
      {applied && preview?.type === 'external_purchase' && <div><button type="button" className="demo-button compact" onClick={onExternal}>前往外部采购确认</button></div>}
    </section>}
  </section>;
}
