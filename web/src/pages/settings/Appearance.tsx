import { useState } from 'react';
import { Check } from 'lucide-react';
import { THEMES, currentTheme, setTheme, type ThemeId } from '../../theme.ts';
import { Mark } from '../../ui/Logo.tsx';

export default function Appearance() {
  const [cur, setCur] = useState<ThemeId>(currentTheme());
  return (
    <div className="col" style={{ gap: 16 }}>
      <p className="dim" style={{ margin: 0, fontSize: 13 }}>Stored in this browser. Monochrome is Trinity's own look.</p>
      <div className="theme-grid stagger">
        {THEMES.map((t) => (
          <button key={t.id} data-theme={t.id === 'monochrome' ? undefined : t.id} className={`theme-card${cur === t.id ? ' active' : ''}`}
            onClick={() => { setTheme(t.id); setCur(t.id); }}>
            <div className="theme-preview">
              <Mark size={34} />
              <div className="col" style={{ gap: 6, flex: 1 }}>
                <span className="tp-line" style={{ width: '70%' }} /><span className="tp-line" style={{ width: '45%' }} />
              </div>
              <span className="dot running" />
            </div>
            <div className="row" style={{ padding: '10px 12px' }}>
              <div className="grow" style={{ textAlign: 'left' }}><b style={{ fontWeight: 500 }}>{t.label}</b><div className="dim" style={{ fontSize: 11.5 }}>{t.hint}</div></div>
              {cur === t.id && <Check width={16} />}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
