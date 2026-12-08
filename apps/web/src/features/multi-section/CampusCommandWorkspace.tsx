import { ArrowLeftRight, CalendarRange, ShieldCheck } from 'lucide-react';
import { motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SectionDTO, TimetableSlotDTO, UndoableAction, UserDTO } from '../../lib/types';
import { M3_SPRINGS, m3Transition, useEffectiveReducedMotion } from '../motion-3d';
import { AdminCampusHub } from './AdminCampusHub';
import { FacultySwapPanel } from './FacultySwapPanel';
import { MultiSectionTeacherGrid } from './MultiSectionTeacherGrid';
import './multi-section.css';

export type CampusCommandSubView = 'grid' | 'swaps' | 'admin';

export interface CampusCommandWorkspaceProps {
  user: UserDTO;
  sections: SectionDTO[];
  activeDate: string;
  refreshNonce?: number;
  onActionRecorded: (action: UndoableAction) => void;
  onSectionsChanged?: () => Promise<void> | void;
  onMutated?: () => void;
  initialSubView?: CampusCommandSubView;
}

export function CampusCommandWorkspace({
  user,
  sections,
  activeDate,
  refreshNonce = 0,
  onActionRecorded,
  onSectionsChanged,
  onMutated,
  initialSubView = 'grid',
}: CampusCommandWorkspaceProps) {
  const reduced = useEffectiveReducedMotion();
  const snapTransition = m3Transition(reduced, M3_SPRINGS.snap);

  const isAdmin = user.role === 'admin';
  const isPrivileged = user.role === 'teacher' || isAdmin;

  const availableViews = useMemo(() => {
    const base: Array<{ id: CampusCommandSubView; label: string; icon: typeof CalendarRange }> = [
      { id: 'grid', label: 'Schedule Grid', icon: CalendarRange },
      { id: 'swaps', label: 'Faculty Swaps', icon: ArrowLeftRight },
    ];
    if (isAdmin) {
      base.push({ id: 'admin', label: 'Admin Hub', icon: ShieldCheck });
    }
    return base;
  }, [isAdmin]);

  const [subView, setSubView] = useState<CampusCommandSubView>(() =>
    initialSubView === 'admin' && !isAdmin ? 'grid' : initialSubView,
  );
  const [swapPrefillSlotId, setSwapPrefillSlotId] = useState<string | null>(null);
  const [localNonce, setLocalNonce] = useState(0);

  useEffect(() => {
    if (initialSubView === 'admin' && !isAdmin) {
      setSubView('grid');
    } else {
      setSubView(initialSubView);
    }
  }, [initialSubView, isAdmin]);

  useEffect(() => {
    if (subView === 'admin' && !isAdmin) {
      setSubView('grid');
    }
  }, [subView, isAdmin]);

  const handleMutated = useCallback(() => {
    setLocalNonce((n) => n + 1);
    onMutated?.();
  }, [onMutated]);

  const handleRequestSwap = useCallback((slot: TimetableSlotDTO) => {
    setSwapPrefillSlotId(slot.id);
    setSubView('swaps');
  }, []);

  const handleInitialSlotConsumed = useCallback(() => {
    setSwapPrefillSlotId(null);
  }, []);

  if (!isPrivileged) {
    return (
      <div className="ms-root">
        <section className="ms-panel glass-panel">
          <div className="ms-empty">
            <ShieldCheck size={24} aria-hidden />
            <span>Campus Multi-Section Command is available for Faculty and Admin roles.</span>
          </div>
        </section>
      </div>
    );
  }

  const combinedNonce = refreshNonce + localNonce;

  return (
    <div className="ms-root">
      <header className="ms-workspace-head glass-panel">
        <div className="ms-head-copy">
          <span className="eyebrow">
            {isAdmin ? 'Admin Campus Operations' : 'Faculty Cross-Section Command'}
          </span>
          <h1 className="ms-head-title">Campus Command Workspace</h1>
          <p className="ms-head-sub">
            Coordinate schedules across {sections.length} campus sections, exchange faculty slots atomically,
            {isAdmin ? ' and govern sections, CRs, global events, and audit history.' : ' and check room or teacher clashes before adding slots.'}
          </p>
        </div>

        <div className="ms-seg-group" role="tablist" aria-label="Campus Command sub-views">
          {availableViews.map((v) => {
            const Icon = v.icon;
            const selected = subView === v.id;
            return (
              <button
                key={v.id}
                type="button"
                role="tab"
                aria-selected={selected}
                className="ms-seg-btn"
                onClick={() => setSubView(v.id)}
              >
                {selected && (
                  <motion.span
                    layoutId="ms-workspace-subview"
                    className="ms-seg-pill"
                    transition={snapTransition}
                  />
                )}
                <Icon size={15} aria-hidden />
                <span>{v.label}</span>
              </button>
            );
          })}
        </div>
      </header>

      {subView === 'grid' && (
        <MultiSectionTeacherGrid
          user={user}
          sections={sections}
          activeDate={activeDate}
          refreshNonce={combinedNonce}
          onActionRecorded={onActionRecorded}
          onMutated={handleMutated}
          onRequestSwap={handleRequestSwap}
        />
      )}

      {subView === 'swaps' && (
        <FacultySwapPanel
          user={user}
          sections={sections}
          activeDate={activeDate}
          refreshNonce={combinedNonce}
          initialFromSlotId={swapPrefillSlotId}
          onInitialSlotConsumed={handleInitialSlotConsumed}
          onActionRecorded={onActionRecorded}
          onMutated={handleMutated}
        />
      )}

      {subView === 'admin' && isAdmin && (
        <AdminCampusHub
          user={user}
          sections={sections}
          activeDate={activeDate}
          refreshNonce={combinedNonce}
          onActionRecorded={onActionRecorded}
          onSectionsChanged={onSectionsChanged}
          onMutated={handleMutated}
        />
      )}
    </div>
  );
}
