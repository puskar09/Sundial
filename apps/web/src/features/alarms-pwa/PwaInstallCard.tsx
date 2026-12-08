import { CheckCircle2, Download, ShieldCheck, Smartphone, Wifi, WifiOff } from 'lucide-react';
import { SundialMark } from '../core-ui/SundialMark';
import type { PwaInstallState } from './usePwaInstall';

export interface PwaInstallCardProps {
  pwa: PwaInstallState;
}

export function PwaInstallCard({ pwa }: PwaInstallCardProps) {
  return (
    <section className="glass-panel" style={{ padding: '1.5rem', display: 'grid', gap: '1.15rem' }} aria-labelledby="pwa-card-title">
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
          <SundialMark size={42} />
          <div>
            <p className="eyebrow">Installable Web App · PWA</p>
            <h2 id="pwa-card-title" style={{ fontSize: '1.15rem', fontWeight: 700 }}>
              Sundial App &amp; Offline Shell
            </h2>
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.5rem' }}>
          <span className={`badge ${pwa.isOnline ? 'badge-live' : 'badge-pending'}`}>
            {pwa.isOnline ? <Wifi size={12} aria-hidden /> : <WifiOff size={12} aria-hidden />}
            {pwa.isOnline ? 'Online' : 'Offline Shell Active'}
          </span>
          <span className="badge">
            <ShieldCheck size={12} aria-hidden />
            {pwa.swReady ? 'Offline Cache Ready' : 'Standard Browser Mode'}
          </span>
        </div>
      </div>

      <p style={{ fontSize: '0.9rem', color: 'var(--ink-muted)', lineHeight: 1.55, maxWidth: '62ch' }}>
        Install Sundial directly to your phone or desktop home screen for a full-screen standalone
        window, cached schedule snapshots offline, and instant morning alarm access — zero app-store
        download required.
      </p>

      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '0.85rem', paddingTop: '0.25rem' }}>
        {pwa.isInstalled ? (
          <span className="badge badge-live" style={{ padding: '0.45rem 0.85rem', fontSize: '0.82rem' }}>
            <CheckCircle2 size={14} aria-hidden />
            Installed as Standalone Sundial App
          </span>
        ) : pwa.canInstall ? (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void pwa.promptInstall()}
          >
            <Download size={15} aria-hidden />
            Install Sundial App
          </button>
        ) : (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.84rem', color: 'var(--ink-muted)' }}>
            <Smartphone size={15} aria-hidden />
            <span>
              Install via browser menu: <strong>Share → Add to Home Screen</strong> (iOS) or{' '}
              <strong>Install Sundial</strong> in the address bar (Chrome / Edge).
            </span>
          </div>
        )}
      </div>
    </section>
  );
}

export function OfflineStatusPill({ isOnline }: { isOnline: boolean }) {
  if (isOnline) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="glass-pill"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '0.5rem',
        padding: '0.4rem 0.85rem',
        fontSize: '0.82rem',
        fontWeight: 500,
        color: 'var(--ink)',
        borderColor: 'color-mix(in oklch, var(--pending) 48%, transparent)',
      }}
    >
      <WifiOff size={14} aria-hidden />
      <span>Offline — showing cached Sundial shell. Live broadcasts resume when reconnected.</span>
    </div>
  );
}
