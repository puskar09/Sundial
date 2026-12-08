import { Lock, LogIn, ShieldCheck, Sparkles, UserCheck, Users } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api } from '../../lib/api';
import { ROLE_LABEL, errorMessage, type UserDTO, type UserRole } from '../../lib/types';

export interface RoleEntryWallProps {
  demoMode: boolean;
  onAuthenticated: (result: { token: string; user: UserDTO; demoMode: boolean }) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

const DEMO_CARDS: ReadonlyArray<{
  role: UserRole;
  persona: string;
  tag: string;
  detail: string;
}> = [
  {
    role: 'student',
    persona: 'Puskar Mishra',
    tag: 'AIMLB · Batch B1',
    detail: 'Live schedule, Now & Next deck, batch-filtered weekly grid.',
  },
  {
    role: 'cr',
    persona: 'Aarav Verma',
    tag: 'AIMLB · Class Rep',
    detail: 'Post quick slot updates (Pending Teacher Ack) & import drafts.',
  },
  {
    role: 'teacher',
    persona: 'Prof. Rajesh Sharma',
    tag: 'Operating Systems',
    detail: 'Verify CR updates in 1 tap, broadcast class status, edit & undo.',
  },
  {
    role: 'admin',
    persona: 'Dr. Meera Kulkarni',
    tag: 'Campus Admin',
    detail: 'Full CRUD across sections & slots, verification, universal undo.',
  },
];

const ROLE_ICON: Record<UserRole, typeof Users> = {
  student: Users,
  cr: UserCheck,
  teacher: ShieldCheck,
  admin: Lock,
};

export function RoleEntryWall({ demoMode, onAuthenticated, theme, onToggleTheme }: RoleEntryWallProps) {
  const [mode, setMode] = useState<'demo' | 'credentials'>(demoMode ? 'demo' : 'credentials');
  const [busyRole, setBusyRole] = useState<UserRole | null>(null);
  const [handle, setHandle] = useState('puskar.aimlb@campus.edu');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function enterDemo(role: UserRole) {
    setError(null);
    setBusyRole(role);
    try {
      const res = await api.enter({ role });
      onAuthenticated({ token: res.token, user: res.user, demoMode: res.demo_mode });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyRole(null);
    }
  }

  async function enterCredentials(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.enter({ email_or_handle: handle.trim(), password });
      onAuthenticated({ token: res.token, user: res.user, demoMode: res.demo_mode });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      style={{
        minHeight: '100dvh',
        display: 'grid',
        gridTemplateRows: 'auto 1fr',
        padding: 'clamp(1rem, 3vw, 2.25rem)',
      }}
    >
      <header
        style={{
          maxWidth: '64rem',
          width: '100%',
          margin: '0 auto',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '1rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
          <span
            aria-hidden
            style={{
              width: '1.75rem',
              height: '1.75rem',
              borderRadius: 'var(--radius-sm)',
              background: 'var(--brand)',
              color: 'var(--ink-on-brand)',
              display: 'grid',
              placeItems: 'center',
              fontFamily: 'var(--font-mono)',
              fontWeight: 600,
              fontSize: '0.8rem',
            }}
          >
            ST
          </span>
          <div>
            <p className="eyebrow" style={{ lineHeight: 1 }}>
              Campus Schedule Ledger
            </p>
            <p style={{ fontSize: '0.9rem', fontWeight: 600 }}>Smart Timetable</p>
          </div>
        </div>

        <button type="button" className="btn btn-sm" onClick={onToggleTheme}>
          {theme === 'dark' ? 'Paper Light' : 'Charcoal Dark'}
        </button>
      </header>

      <main
        style={{
          maxWidth: '64rem',
          width: '100%',
          margin: '0 auto',
          display: 'grid',
          alignContent: 'center',
          gap: '1.75rem',
          paddingBlock: '2rem',
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: '1rem' }}>
          <div style={{ maxWidth: '38rem' }}>
            <p className="eyebrow" style={{ marginBottom: '0.5rem' }}>
              Stage V1 · Live Section Dispatch
            </p>
            <h1 style={{ fontSize: 'clamp(1.75rem, 3.6vw, 2.65rem)', fontWeight: 700 }}>
              Every class change, verified in one room.
            </h1>
            <p style={{ marginTop: '0.65rem', color: 'var(--ink-muted)', fontSize: '0.98rem' }}>
              Pick a campus role for Presentation Mode, or sign in with your institutional handle.
            </p>
          </div>

          {demoMode ? (
            <div
              role="tablist"
              aria-label="Entry mode"
              className="well"
              style={{ display: 'inline-flex', padding: '0.2rem', gap: '0.2rem' }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'demo'}
                className={`btn btn-sm ${mode === 'demo' ? 'btn-primary' : 'btn-quiet'}`}
                onClick={() => setMode('demo')}
              >
                <Sparkles size={14} aria-hidden />
                Presentation Demo
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'credentials'}
                className={`btn btn-sm ${mode === 'credentials' ? 'btn-primary' : 'btn-quiet'}`}
                onClick={() => setMode('credentials')}
              >
                <LogIn size={14} aria-hidden />
                Sign In
              </button>
            </div>
          ) : null}
        </div>

        {error ? (
          <div role="alert" className="card" style={{ padding: '0.85rem 1rem', borderColor: 'var(--danger)', color: 'var(--cancelled-ink)', background: 'var(--cancelled-soft)' }}>
            {error}
          </div>
        ) : null}

        {mode === 'demo' && demoMode ? (
          <section
            aria-label="One-tap demo roles"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(14.5rem, 1fr))',
              gap: '0.9rem',
            }}
          >
            {DEMO_CARDS.map((card) => {
              const Icon = ROLE_ICON[card.role];
              const isBusy = busyRole === card.role;
              return (
                <button
                  key={card.role}
                  type="button"
                  disabled={busyRole !== null}
                  onClick={() => void enterDemo(card.role)}
                  className="card"
                  style={{
                    textAlign: 'left',
                    padding: '1.15rem',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: '1rem',
                    transition: 'transform var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out)',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                      <span className="badge">{ROLE_LABEL[card.role]}</span>
                      <Icon size={16} aria-hidden style={{ color: 'var(--ink-muted)' }} />
                    </div>
                    <h2 style={{ fontSize: '1.15rem', marginTop: '0.75rem' }}>{card.persona}</h2>
                    <p className="mono" style={{ fontSize: '0.76rem', color: 'var(--brand)', marginTop: '0.2rem' }}>
                      {card.tag}
                    </p>
                    <p style={{ fontSize: '0.85rem', color: 'var(--ink-muted)', marginTop: '0.55rem' }}>
                      {card.detail}
                    </p>
                  </div>
                  <span
                    className="mono"
                    style={{
                      fontSize: '0.76rem',
                      fontWeight: 600,
                      color: 'var(--ink)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.35rem',
                    }}
                  >
                    {isBusy ? 'Entering…' : `Enter as ${ROLE_LABEL[card.role]} →`}
                  </span>
                </button>
              );
            })}
          </section>
        ) : (
          <form
            onSubmit={enterCredentials}
            className="card"
            style={{ maxWidth: '28rem', padding: '1.4rem', display: 'grid', gap: '0.9rem' }}
          >
            <h2 style={{ fontSize: '1.15rem' }}>Account Sign In</h2>
            <div>
              <label className="label" htmlFor="login-handle">
                Campus email or handle
              </label>
              <input
                id="login-handle"
                className="field"
                value={handle}
                onChange={(e) => setHandle(e.target.value)}
                required
                autoComplete="username"
              />
            </div>
            <div>
              <label className="label" htmlFor="login-password">
                Password
              </label>
              <input
                id="login-password"
                type="password"
                className="field"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
                placeholder="Enter password"
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Signing in…' : 'Sign In'}
            </button>
          </form>
        )}
      </main>
    </div>
  );
}
