import type { Mode, Visibility } from '../lib/api.ts';
import { modeIcon, modeLabel } from '../lib/format.ts';

export function ModePicker({ value, onChange }: { value: Mode; onChange: (m: Mode) => void }) {
  return (
    <div className="seg" role="radiogroup" aria-label="Travel mode">
      {(['driving', 'bicycling', 'walking'] as Mode[]).map((m) => (
        <button key={m} type="button" role="radio" aria-checked={value === m} className={value === m ? 'on' : ''} onClick={() => onChange(m)}>
          {modeIcon(m)} {modeLabel(m)}
        </button>
      ))}
    </div>
  );
}

const VIS: Record<Visibility, [string, string]> = {
  public: ['🌍 Public', 'Listed in Explore; anyone can view'],
  unlisted: ['🔗 Link only', 'Anyone with the link can view'],
  private: ['🔒 Private', 'Only you can view'],
};

export function VisibilityPicker({ value, onChange }: { value: Visibility; onChange: (v: Visibility) => void }) {
  return (
    <div>
      <div className="seg" role="radiogroup" aria-label="Who can see this route">
        {(Object.keys(VIS) as Visibility[]).map((v) => (
          <button key={v} type="button" role="radio" aria-checked={value === v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>
            {VIS[v][0]}
          </button>
        ))}
      </div>
      <p className="muted small">{VIS[value][1]}</p>
    </div>
  );
}
