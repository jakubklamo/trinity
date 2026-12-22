import { lang, LANGS, setLang, type Lang } from '../i18n.ts';

/** Every language in its own words, so it can be found from any other one. */
export default function LangPicker({ small }: { small?: boolean }) {
  return (
    <select className="input" aria-label="Language" value={lang} onChange={(e) => setLang(e.target.value as Lang)} style={small ? { width: 'auto', height: 30, fontSize: 12, margin: '18px auto 0', display: 'block', opacity: 0.7 } : { width: 180 }}>
      {Object.entries(LANGS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
    </select>
  );
}
