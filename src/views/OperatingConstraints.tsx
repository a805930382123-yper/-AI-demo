import { useState } from 'react';
import type { Run } from './InventoryView';
import type { StoreFacts } from './LedgerView';
import { Alert, newCommandId } from './shared';

export function OperatingConstraints({ facts, run }: { facts: StoreFacts; run: Run }) {
  const constraints = facts.store.constraints;
  const [days, setDays] = useState(String(constraints.coverageDays));
  const [trialBudget, setTrialBudget] = useState(constraints.trialBudgetCents === null ? '' : String(constraints.trialBudgetCents / 100));
  const [trialCapacity, setTrialCapacity] = useState(constraints.trialCapacity === null ? '' : String(constraints.trialCapacity));
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  return <section className="demo-card demo-stack">
    <h2>经营约束</h2>
    <form className="demo-stack" onSubmit={event => {
      event.preventDefault();
      if (!/^\d+$/u.test(days) || Number(days) < 1 || trialBudget && !/^\d+(?:\.\d{1,2})?$/u.test(trialBudget) ||
          trialCapacity && !/^\d+$/u.test(trialCapacity)) {
        setNotice({ text: '请填写有效覆盖天数、试卖预算和空间。', error: true });
        return;
      }
      const result = run({ type: 'set_operating_constraints', id: newCommandId('operating-constraints'), storeId: facts.store.id,
        coverageDays: Number(days), trialBudgetCents: trialBudget === '' ? null : Math.round(Number(trialBudget) * 100),
        trialCapacity: trialCapacity === '' ? null : Number(trialCapacity),
      });
      setNotice(result.ok ? { text: '经营约束已更新，待确认建议已刷新。' } : { text: result.error, error: true });
    }}>
      <div className="demo-form-grid">
        <label className="demo-field">常规覆盖（天）<input inputMode="numeric" className="demo-input" value={days} onChange={event => setDays(event.currentTarget.value)} /></label>
        <label className="demo-field">新品预算（元）<input inputMode="decimal" className="demo-input" value={trialBudget} placeholder="待核实" onChange={event => setTrialBudget(event.currentTarget.value)} /></label>
        <label className="demo-field">新品可用空间（件）<input inputMode="numeric" className="demo-input" value={trialCapacity} placeholder="待核实" onChange={event => setTrialCapacity(event.currentTarget.value)} /></label>
      </div>
      <div><button type="submit" className="demo-button compact">保存经营约束</button></div>
      {notice && <Alert error={notice.error}>{notice.text}</Alert>}
    </form>
  </section>;
}
