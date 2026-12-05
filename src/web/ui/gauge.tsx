import { useFormat } from '@web/i18n';
import { cn } from '@web/lib/cn';

/** Level thresholds of the context gauge (Plan "Sidebar": from 70 % yellow, from 85 % red). */
export const GAUGE_THRESHOLDS = { warning: 70, danger: 85 } as const;

export type GaugeLevel = 'normal' | 'warning' | 'danger';

export function gaugeLevel(
  percent: number,
  thresholds: { warning: number; danger: number } = GAUGE_THRESHOLDS,
): GaugeLevel {
  if (percent >= thresholds.danger) return 'danger';
  if (percent >= thresholds.warning) return 'warning';
  return 'normal';
}

const FILL: Readonly<Record<GaugeLevel, string>> = {
  normal: 'bg-foreground/45',
  warning: 'bg-warning',
  danger: 'bg-destructive',
};

export interface GaugeProps {
  /** 0–100 (values above 100 are shown full). */
  value: number;
  /** Accessible name, from `t()` (e.g. "Context"). */
  label: string;
  /** Visible percentage next to the bar (default true; the level is then readable without color). */
  showValue?: boolean;
  className?: string;
  barClassName?: string;
  thresholds?: { warning: number; danger: number };
  /**
   * WP-63: the level from elsewhere (context: color = share of the model window, fill = up to the
   * autocompact) instead of `gaugeLevel(value)`.
   */
  level?: GaugeLevel;
  /** WP-63: visible text instead of the percentage (e.g. "260K"). */
  valueText?: string;
  /** WP-63: `aria-valuetext` instead of the visible text (e.g. "260K of 400K until autocompact"). */
  valueLabel?: string;
  /**
   * WP-147: the widest text the value can take ("100 %"): the value keeps that width, right-aligned,
   * so a new digit (9 % → 10 %) moves nothing next to the gauge.
   */
  reserveText?: string;
}

/**
 * Horizontal level meter (base of WP-16's ContextGauge): `role="meter"` with the formatted
 * percentage as `aria-valuetext`.
 */
export function Gauge({
  value,
  label,
  showValue = true,
  className,
  barClassName,
  thresholds,
  level: levelOverride,
  valueText,
  valueLabel,
  reserveText,
}: GaugeProps) {
  const format = useFormat();
  const clamped = Math.min(100, Math.max(0, value));
  const level = levelOverride ?? gaugeLevel(value, thresholds);
  const text = valueText ?? format.percent(value);
  return (
    <div
      data-slot="gauge"
      data-level={level}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped)}
      aria-valuetext={valueLabel ?? text}
      className={cn('inline-flex items-center gap-1.5', className)}
    >
      <span className={cn('bg-muted relative h-1.5 w-16 overflow-hidden rounded-full', barClassName)}>
        <span
          className={cn('absolute inset-y-0 left-0 rounded-full transition-[width]', FILL[level])}
          style={{ width: `${String(clamped)}%` }}
        />
      </span>
      {showValue ? (
        <span
          data-slot="gauge-value"
          className={cn(
            'text-2xs tabular-nums',
            reserveText !== undefined && 'inline-grid justify-items-end',
            level === 'normal'
              ? 'text-muted-foreground'
              : level === 'warning'
                ? 'text-warning'
                : 'text-destructive',
          )}
        >
          {reserveText === undefined ? (
            text
          ) : (
            <>
              {/* Both texts share one grid cell: the cell is as wide as the wider one. */}
              <span aria-hidden className="invisible col-start-1 row-start-1">
                {reserveText}
              </span>
              <span className="col-start-1 row-start-1">{text}</span>
            </>
          )}
        </span>
      ) : null}
    </div>
  );
}
