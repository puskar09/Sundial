import { X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../../lib/api';
import { errorMessage, type SectionDTO, type UserDTO } from '../../lib/types';

export interface OnboardingModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: UserDTO;
  sections: SectionDTO[];
  onSaved: (updated: UserDTO) => void;
}

export function OnboardingModal({ isOpen, onClose, user, sections, onSaved }: OnboardingModalProps) {
  const initialSectionId = user.section_id ?? sections[0]?.id ?? '';
  const [sectionId, setSectionId] = useState(initialSectionId);
  const [labBatch, setLabBatch] = useState(user.lab_batch || 'B1');
  const [rollNumber, setRollNumber] = useState(user.roll_number ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSectionId(user.section_id ?? sections[0]?.id ?? '');
    setLabBatch(user.lab_batch || 'B1');
    setRollNumber(user.roll_number ?? '');
    setError(null);
  }, [isOpen, user, sections]);

  const activeSection = sections.find((s) => s.id === sectionId);
  const batches = activeSection ? ['ALL', ...activeSection.batches] : ['ALL', 'B1', 'B2'];

  useEffect(() => {
    if (activeSection && labBatch !== 'ALL' && !activeSection.batches.includes(labBatch)) {
      setLabBatch(activeSection.batches[0] ?? 'ALL');
    }
  }, [activeSection, labBatch]);

  if (!isOpen) return null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!sectionId) return;
    setSaving(true);
    setError(null);
    try {
      const res = await api.updatePreferences({
        section_id: sectionId,
        lab_batch: labBatch,
        roll_number: rollNumber.trim() ? rollNumber.trim() : null,
      });
      onSaved(res.user);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="onboard-title">
        <form
          onSubmit={submit}
          className="card"
          style={{
            width: 'min(28rem, 100%)',
            padding: '1.35rem',
            boxShadow: 'var(--shadow-lifted)',
            display: 'grid',
            gap: '1rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '1rem' }}>
            <div>
              <p className="eyebrow">Section & Batch</p>
              <h2 id="onboard-title" style={{ fontSize: '1.2rem', marginTop: '0.2rem' }}>
                Join your section roster
              </h2>
            </div>
            <button type="button" className="btn btn-quiet btn-icon btn-sm" onClick={onClose} aria-label="Close">
              <X size={16} />
            </button>
          </div>

          <div>
            <label className="label" htmlFor="onboard-section">
              Section
            </label>
            <select
              id="onboard-section"
              className="field"
              value={sectionId}
              onChange={(e) => setSectionId(e.target.value)}
              required
            >
              {sections.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} — {s.department} ({s.semester_or_grade})
                </option>
              ))}
            </select>
          </div>

          <div>
            <span className="label">Lab Batch</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }} role="group" aria-label="Lab Batch">
              {batches.map((b) => (
                <button
                  key={b}
                  type="button"
                  aria-pressed={labBatch === b}
                  className={`btn btn-sm mono ${labBatch === b ? 'btn-primary' : ''}`}
                  onClick={() => setLabBatch(b)}
                >
                  {b === 'ALL' ? 'All batches' : `Batch ${b}`}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="label" htmlFor="onboard-roll">
              Roll Number
            </label>
            <input
              id="onboard-roll"
              className="field mono"
              value={rollNumber}
              onChange={(e) => setRollNumber(e.target.value)}
              placeholder="e.g. 22AIML042"
            />
          </div>

          {error ? (
            <p role="alert" style={{ fontSize: '0.84rem', color: 'var(--cancelled-ink)' }}>
              {error}
            </p>
          ) : null}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '0.25rem' }}>
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save & Apply'}
            </button>
          </div>
        </form>
      </div>
    </>
  );
}
