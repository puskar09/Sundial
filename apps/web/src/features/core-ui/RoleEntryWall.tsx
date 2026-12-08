import { Lock, LogIn, Moon, ShieldCheck, Sparkles, Sun, UserCheck, UserPlus, Users } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { api, type PublicSectionOption } from '../../lib/api';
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

type EntryMode = 'demo' | 'credentials' | 'signup';

export function RoleEntryWall({ demoMode, onAuthenticated, theme, onToggleTheme }: RoleEntryWallProps) {
  const [mode, setMode] = useState<EntryMode>(demoMode ? 'demo' : 'credentials');
  const [busyRole, setBusyRole] = useState<UserRole | null>(null);
  const [handle, setHandle] = useState('puskar.mishra@campus.edu');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sign-up state
  const [sections, setSections] = useState<PublicSectionOption[]>([]);
  const [signupName, setSignupName] = useState('');
  const [signupHandle, setSignupHandle] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [signupConfirm, setSignupConfirm] = useState('');
  const [signupRole, setSignupRole] = useState<'student' | 'teacher'>('student');
  const [signupSectionId, setSignupSectionId] = useState('');
  const [signupBatch, setSignupBatch] = useState('B1');
  const [signupRoll, setSignupRoll] = useState('');

  useEffect(() => {
    if (mode !== 'signup' || sections.length > 0) return undefined;
    let cancelled = false;
    api
      .publicSections()
      .then((res) => {
        if (cancelled) return;
        setSections(res.sections);
        const preferred =
          res.sections.find((s) => s.code === 'AIMLB') ?? res.sections[0] ?? null;
        if (preferred) {
          setSignupSectionId(preferred.id);
          setSignupBatch(preferred.batches[0] ?? 'ALL');
        }
      })
      .catch(() => {
        // fallback: server assigns default section if list failed to load
      });
    return () => {
      cancelled = true;
    };
  }, [mode, sections.length]);

  const activeSignupSection = useMemo(
    () => sections.find((s) => s.id === signupSectionId) ?? null,
    [sections, signupSectionId],
  );

  function switchMode(next: EntryMode) {
    setError(null);
    setMode(next);
  }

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

  async function submitSignUp(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (signupPassword.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (signupPassword !== signupConfirm) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const roleToUse = demoMode ? signupRole : 'student';
      const res = await api.register({
        name: signupName.trim(),
        email_or_handle: signupHandle.trim(),
        password: signupPassword,
        role: roleToUse,
        section_id: roleToUse === 'student' && signupSectionId ? signupSectionId : null,
        lab_batch: roleToUse === 'student' ? signupBatch : 'ALL',
        roll_number: roleToUse === 'student' && signupRoll.trim() ? signupRoll.trim() : null,
      });
      setHandle(res.user.email_or_handle);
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
              {demoMode
                ? 'Pick a campus role for Presentation Mode, sign in, or create a persistent account.'
                : 'Sign in with your institutional credentials or create a new student account.'}
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Entry mode"
            className="glass-pill"
            style={{ display: 'inline-flex', flexWrap: 'wrap', padding: '0.25rem', gap: '0.25rem' }}
          >
            {demoMode ? (
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'demo'}
                className={`btn btn-sm ${mode === 'demo' ? 'btn-primary' : 'btn-quiet'}`}
                onClick={() => switchMode('demo')}
              >
                <Sparkles size={14} aria-hidden />
                Presentation Demo
              </button>
            ) : null}
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'credentials'}
              className={`btn btn-sm ${mode === 'credentials' ? 'btn-primary' : 'btn-quiet'}`}
              onClick={() => switchMode('credentials')}
            >
              <LogIn size={14} aria-hidden />
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signup'}
              className={`btn btn-sm ${mode === 'signup' ? 'btn-primary' : 'btn-quiet'}`}
              onClick={() => switchMode('signup')}
            >
              <UserPlus size={14} aria-hidden />
              Sign Up
            </button>
          </div>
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
        ) : mode === 'signup' ? (
          <form
            onSubmit={submitSignUp}
            className="glass-panel-elevated"
            style={{ maxWidth: '32rem', width: '100%', padding: '1.6rem', display: 'grid', gap: '1rem' }}
          >
            <div>
              <h2 style={{ fontSize: '1.22rem' }}>Create Sundial Account</h2>
              <p style={{ fontSize: '0.84rem', color: 'var(--ink-muted)', marginTop: '0.25rem' }}>
                Saved securely in the database with encrypted credentials — sign back in anytime.
              </p>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(12rem, 1fr))', gap: '0.85rem' }}>
              <div>
                <label className="label" htmlFor="signup-name">
                  Full Name
                </label>
                <input
                  id="signup-name"
                  className="field"
                  value={signupName}
                  onChange={(e) => setSignupName(e.target.value)}
                  required
                  minLength={2}
                  autoComplete="name"
                  placeholder="e.g. Puskar Mishra"
                />
              </div>

              <div>
                <label className="label" htmlFor="signup-handle">
                  Email or Handle
                </label>
                <input
                  id="signup-handle"
                  className="field"
                  value={signupHandle}
                  onChange={(e) => setSignupHandle(e.target.value)}
                  required
                  minLength={3}
                  autoComplete="email"
                  placeholder="you@campus.edu"
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(12rem, 1fr))', gap: '0.85rem' }}>
              <div>
                <label className="label" htmlFor="signup-password">
                  Password
                </label>
                <input
                  id="signup-password"
                  type="password"
                  className="field"
                  value={signupPassword}
                  onChange={(e) => setSignupPassword(e.target.value)}
                  required
                  minLength={6}
                  autoComplete="new-password"
                  placeholder="Min. 6 characters"
                />
              </div>

              <div>
                <label className="label" htmlFor="signup-confirm">
                  Confirm Password
                </label>
                <input
                  id="signup-confirm"
                  type="password"
                  className="field"
                  value={signupConfirm}
                  onChange={(e) => setSignupConfirm(e.target.value)}
                  required
                  minLength={6}
                  autoComplete="new-password"
                  placeholder="Re-enter password"
                />
              </div>
            </div>

            {demoMode ? (
              <div>
                <label className="label" htmlFor="signup-role">
                  Account Role
                </label>
                <select
                  id="signup-role"
                  className="field"
                  value={signupRole}
                  onChange={(e) => setSignupRole(e.target.value as 'student' | 'teacher')}
                >
                  <option value="student">Student</option>
                  <option value="teacher">Teacher / Faculty</option>
                </select>
              </div>
            ) : null}

            {(signupRole === 'student' || !demoMode) ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(8.5rem, 1fr))', gap: '0.85rem' }}>
                <div>
                  <label className="label" htmlFor="signup-section">
                    Section
                  </label>
                  <select
                    id="signup-section"
                    className="field"
                    value={signupSectionId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSignupSectionId(nextId);
                      const nextSec = sections.find((s) => s.id === nextId);
                      if (nextSec && nextSec.batches.length > 0 && !nextSec.batches.includes(signupBatch)) {
                        setSignupBatch(nextSec.batches[0] ?? 'ALL');
                      }
                    }}
                  >
                    {sections.length === 0 ? (
                      <option value="">Default Section</option>
                    ) : (
                      sections.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.code} — {s.department}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div>
                  <label className="label" htmlFor="signup-batch">
                    Lab Batch
                  </label>
                  <select
                    id="signup-batch"
                    className="field"
                    value={signupBatch}
                    onChange={(e) => setSignupBatch(e.target.value)}
                  >
                    {(activeSignupSection?.batches ?? ['B1', 'B2']).map((b) => (
                      <option key={b} value={b}>
                        Batch {b}
                      </option>
                    ))}
                    <option value="ALL">All Batches</option>
                  </select>
                </div>

                <div>
                  <label className="label" htmlFor="signup-roll">
                    Roll No. (Optional)
                  </label>
                  <input
                    id="signup-roll"
                    className="field mono"
                    value={signupRoll}
                    onChange={(e) => setSignupRoll(e.target.value)}
                    placeholder="e.g. AIMLB-42"
                  />
                </div>
              </div>
            ) : null}

            <button type="submit" className="btn btn-primary" disabled={submitting}>
              <UserPlus size={15} aria-hidden />
              {submitting ? 'Creating account…' : 'Create Account & Sign In'}
            </button>

            <p style={{ fontSize: '0.83rem', color: 'var(--ink-muted)', textAlign: 'center' }}>
              Already have an account?{' '}
              <button
                type="button"
                className="btn btn-sm btn-quiet"
                style={{ padding: '0 0.35rem', minHeight: 'auto', textDecoration: 'underline' }}
                onClick={() => switchMode('credentials')}
              >
                Sign In
              </button>
            </p>
          </form>
        ) : (
          <form
            onSubmit={enterCredentials}
            className="glass-panel-elevated"
            style={{ maxWidth: '28rem', width: '100%', padding: '1.6rem', display: 'grid', gap: '1rem' }}
          >
            <div>
              <h2 style={{ fontSize: '1.2rem' }}>Account Sign In</h2>
              <p style={{ fontSize: '0.84rem', color: 'var(--ink-muted)', marginTop: '0.25rem' }}>
                Use your registered email/handle and password.
              </p>
            </div>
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

            <p style={{ fontSize: '0.83rem', color: 'var(--ink-muted)', textAlign: 'center' }}>
              Need a new account?{' '}
              <button
                type="button"
                className="btn btn-sm btn-quiet"
                style={{ padding: '0 0.35rem', minHeight: 'auto', textDecoration: 'underline' }}
                onClick={() => switchMode('signup')}
              >
                Sign Up
              </button>
            </p>
          </form>
        )}
      </main>
    </div>
  );
}
