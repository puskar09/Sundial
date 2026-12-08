import NumberFlow from '@number-flow/react';
import type { CSSProperties } from 'react';
import { useEffectiveReducedMotion } from './springs';
import './motion-3d.css';

export interface OdometerCounterProps {
  value: number;
  prefix?: string;
  suffix?: string;
  label?: string;
  className?: string;
}

const FORMAT = { maximumFractionDigits: 0, useGrouping: false } as const;

/**
 * Rolling odometer for DISCRETE values only (minutes left, attendance %, safe bunks).
 * Never feed it a per-frame stream. Width is reserved in `ch` units (min. 3 digits) and digits are
 * tabular, so the surrounding layout never jitters while digits roll.
 */
export function OdometerCounter({ value, prefix = '', suffix = '', label, className }: OdometerCounterProps) {
  const reduced = useEffectiveReducedMotion();
  const safe = Number.isFinite(value) ? Math.round(value) : 0;
  const digits = Math.max(3, String(Math.abs(safe)).length);
  const reserved = digits + (safe < 0 ? 1 : 0) + prefix.length + suffix.length;
  const style = { '--m3d-odo-ch': `${reserved}ch` } as CSSProperties;

  return (
    <span className={['m3d-odometer', className].filter(Boolean).join(' ')} style={style}>
      {label ? <span className="m3d-odometer__label">{label}</span> : null}
      <span className="m3d-odometer__value">
        <NumberFlow
          value={safe}
          prefix={prefix}
          suffix={suffix}
          format={FORMAT}
          animated={!reduced}
        />
      </span>
    </span>
  );
}
