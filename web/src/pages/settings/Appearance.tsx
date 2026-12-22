import { useState } from 'react';
import { Check } from 'lucide-react';
import { THEMES, currentTheme, setTheme, type ThemeId } from '../../theme.ts';
import { Mark } from '../../ui/Logo.tsx';
import { Switch } from '../../ui/Bits.tsx';
import LangPicker from '../../ui/LangPicker.tsx';
import { usePrefs } from '../../prefs.ts';

export default function Appearance() {
  const [cur, setCur] = useState<ThemeId>(currentTheme());
  const [prefs, setPrefs] = usePrefs();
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
      <div className="card card-body row" style={{ gap: 12 }}>
        <div className="grow"><b style={{ fontWeight: 500 }}>Language</b><div className="dim" style={{ fontSize: 12 }}>For this browser. Messages sent to your channels stay in English.</div></div>
        <LangPicker />
      </div>
      <div className="card card-body row" style={{ gap: 12 }}>
        <div className="grow"><b style={{ fontWeight: 500 }}>Response times on tiles</b><div className="dim" style={{ fontSize: 12 }}>How fast each app and integration answered, in milliseconds. Synced to your account.</div></div>
        <Switch on={prefs.latency !== false} onChange={(v) => setPrefs({ latency: v })} label="Response times on tiles" />
      </div>
    </div>
  );
}
