import { Lock, LogIn, Moon, ShieldCheck, Sparkles, Sun, UserCheck, Users } from 'lucide-react';
import { motion } from 'motion/react';
import { useState, type FormEvent } from 'react';
import { api } from '../../lib/api';
import { ROLE_LABEL, errorMessage, type UserDTO, type UserRole } from '../../lib/types';
import { SundialMark } from './SundialMark';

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
    detail: 'Live schedule, 3D attendance flip cards, What-If simulator & alarms.',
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
    detail: '10-sec roll-call, verify CR updates in 1 tap, broadcast & undo.',
  },
  {
    role: 'admin',
    persona: 'Dr. Meera Kulkarni',
    tag: 'Campus Admin',
    detail: 'Full CRUD across sections, slots & holidays with universal undo.',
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
  const [handle, setHandle] = useState('puskar.mishra@campus.edu');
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
      className="shell-stage"
      style={{
        display: 'grid',
        gridTemplateRows: 'auto 1fr',
        paddingBlock: '1.5rem 2.5rem',
      }}
    >
      <header
        className="shell-container"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '1rem',
        }}
      >
        <div
          className="glass-pill"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '0.65rem',
            padding: '0.4rem 0.9rem 0.4rem 0.45rem',
          }}
        >
          <SundialMark size={32} />
          <div>
            <p className="eyebrow" style={{ lineHeight: 1.05 }}>
              Campus OS
            </p>
            <p style={{ fontSize: '0.9rem', fontWeight: 700, letterSpacing: '-0.01em' }}>Sundial</p>
          </div>
        </div>

        <button
          type="button"
          className="btn btn-sm"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        >
          {theme === 'dark' ? <Sun size={14} aria-hidden /> : <Moon size={14} aria-hidden />}
          <span>{theme === 'dark' ? 'Ivory Light' : 'Obsidian Dark'}</span>
        </button>
      </header>

      <main
        className="shell-container"
        style={{
          display: 'grid',
          alignContent: 'center',
          gap: '2rem',
          paddingBlock: '2rem',
        }}
      >
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'flex-end',
            justifyContent: 'space-between',
            gap: '1.25rem',
          }}
        >
          <div style={{ maxWidth: '40rem' }}>
            <p className="eyebrow" style={{ marginBottom: '0.55rem' }}>
              Spatial Studio · Live Campus Schedule
            </p>
            <h1 style={{ fontSize: 'clamp(1.85rem, 3.8vw, 2.85rem)', fontWeight: 700 }}>
              Every class, roll-call & alarm in sync.
            </h1>
            <p style={{ marginTop: '0.75rem', color: 'var(--ink-muted)', fontSize: '1rem' }}>
              Pick a campus role for Presentation Mode, or sign in with your institutional handle.
            </p>
          </div>

          {demoMode ? (
            <div
              role="tablist"
              aria-label="Entry mode"
              className="glass-pill"
              style={{ display: 'inline-flex', padding: '0.25rem', gap: '0.25rem' }}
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
          <div
            role="alert"
            className="glass-panel"
            style={{
              padding: '0.9rem 1.15rem',
              borderColor: 'var(--danger)',
              color: 'var(--cancelled-ink)',
              background: 'var(--cancelled-soft)',
            }}
          >
            {error}
          </div>
        ) : null}

        {mode === 'demo' && demoMode ? (
          <section
            aria-label="One-tap demo roles"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(15rem, 1fr))',
              gap: '1rem',
            }}
          >
            {DEMO_CARDS.map((card) => {
              const Icon = ROLE_ICON[card.role];
              const isBusy = busyRole === card.role;
              return (
                <motion.button
                  key={card.role}
                  type="button"
                  disabled={busyRole !== null}
                  onClick={() => void enterDemo(card.role)}
                  whileHover={{ y: -3 }}
                  whileTap={{ scale: 0.985 }}
                  transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                  className="glass-panel glass-reactive"
                  style={{
                    textAlign: 'left',
                    padding: '1.3rem',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: '1.1rem',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                      <span className="badge">{ROLE_LABEL[card.role]}</span>
                      <Icon size={16} aria-hidden style={{ color: 'var(--ink-muted)' }} />
                    </div>
                    <h2 style={{ fontSize: '1.18rem', marginTop: '0.85rem' }}>{card.persona}</h2>
                    <p className="mono" style={{ fontSize: '0.76rem', color: 'var(--brand)', marginTop: '0.25rem', fontWeight: 600 }}>
                      {card.tag}
                    </p>
                    <p style={{ fontSize: '0.86rem', color: 'var(--ink-muted)', marginTop: '0.6rem', lineHeight: 1.5 }}>
                      {card.detail}
                    </p>
                  </div>
                  <span
                    className="mono"
                    style={{
                      fontSize: '0.76rem',
                      fontWeight: 650,
                      color: 'var(--ink)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.35rem',
                    }}
                  >
                    {isBusy ? 'Entering…' : `Enter as ${ROLE_LABEL[card.role]} →`}
                  </span>
                </motion.button>
              );
            })}
          </section>
        ) : (
          <form
            onSubmit={enterCredentials}
            className="glass-panel-elevated"
            style={{ maxWidth: '28rem', padding: '1.6rem', display: 'grid', gap: '1rem' }}
          >
            <h2 style={{ fontSize: '1.2rem' }}>Account Sign In</h2>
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
