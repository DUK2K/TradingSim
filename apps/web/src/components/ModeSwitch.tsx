import { useEffect, useId, useRef, useState } from 'react';
import { useApp } from '../context';
import { useSegIndicator } from './ui';

/** Global Easy / Full switch. It changes how much is shown, never the game or its rules. */
export function ModeSwitch() {
  const { view, setView } = useApp();
  const [info, setInfo] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const uid = useId();
  const seg = useSegIndicator<HTMLDivElement>(view);
  useEffect(() => {
    if (!info) return;
    const h = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setInfo(false);
    window.addEventListener('mousedown', h);
    return () => window.removeEventListener('mousedown', h);
  }, [info]);
  return (
    <div className="modeswitch" ref={ref} style={{ position: 'relative' }}>
      <div className="seg" ref={seg} role="radiogroup" aria-label="Interface: Easy (simplified) or Full" aria-describedby={uid}>
        <span className="ind" aria-hidden />
        {(['easy', 'full'] as const).map((v) => (
          <button key={v} type="button" role="radio" aria-checked={view === v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>
            {v === 'easy' ? 'Easy' : 'Full'}
          </button>
        ))}
      </div>
      <button type="button" className="link why" onClick={() => setInfo((v) => !v)} aria-expanded={info} aria-controls={uid}>
        {view === 'easy' ? 'Simplified' : 'All details'}
      </button>
      <div id={uid} role="note" className={info ? 'tooltip' : 'visually-hidden'} style={info ? { position: 'absolute', top: '110%', right: 0, width: 300 } : undefined}>
        <b>Easy or Full view</b>
        Easy shows the essentials in plain language; Full shows every statistic and tool. It only changes how much is shown: the game, its rules and your holdings stay exactly the same.
      </div>
    </div>
  );
}

