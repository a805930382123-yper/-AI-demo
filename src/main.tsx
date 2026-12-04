import { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createBaseline } from './fixtures';
import { executeCommand, type BusinessCommand, type CommandResult } from './services/businessService';
import { loadBusinessState, persistBusinessState } from './services/persistence';
import DemoApp from './views/DemoApp';
import './style.css';

function readLocalState() {
  try {
    return loadBusinessState(window.localStorage);
  } catch {
    return { state: createBaseline(), raw: null, legacyPresent: false, storageError: '当前环境无法读取本地演示数据。' };
  }
}

function App() {
  const [initial] = useState(readLocalState);
  const saved = useRef(initial);
  const [state, setState] = useState(initial.state);
  const [storageError, setStorageError] = useState(initial.storageError);

  function commit(next: typeof state): string | undefined {
    try {
      const raw = persistBusinessState(window.localStorage, saved.current.raw, next);
      saved.current = { ...saved.current, state: next, raw, storageError: undefined };
      setState(next);
      setStorageError(undefined);
    } catch (error) {
      const message = error instanceof Error ? error.message : '无法保存本地演示数据。';
      setStorageError(message);
      return message;
    }
  }

  function run(command: BusinessCommand): CommandResult {
    const current = saved.current;
    if (current.storageError) return { ok: false, state: current.state, error: current.storageError };
    const result = executeCommand(current.state, command);
    if (!result.ok || result.duplicate) return result;
    const message = commit(result.state);
    return message ? { ok: false, state: current.state, error: message } : result;
  }

  return <DemoApp state={state} run={run} onReset={() => commit(createBaseline())}
    legacyPresent={initial.legacyPresent} storageError={storageError} />;
}

createRoot(document.getElementById('root')!).render(<App />);
