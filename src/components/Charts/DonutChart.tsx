import React from 'react';

export interface DonutSegment {
  label: string;
  value: number;
  color: string;
}

interface DonutChartProps {
  segments: DonutSegment[];
  size?: number;
  thickness?: number;
  centerValue?: React.ReactNode;
  centerLabel?: string;
  trackColor?: string;
  className?: string;
}

/**
 * Diagram lingkaran (donut chart) berbasis SVG untuk menampilkan
 * persebaran status atau persentase dalam satu visual yang ringkas.
 *
 * - Setiap segmen mewakili jumlah status/kegiatan.
 * - Nilai di tengah diagram ditentukan lewat `centerValue` (mis. persentase kehadiran).
 */
export const DonutChart: React.FC<DonutChartProps> = ({
  segments,
  size = 160,
  thickness = 18,
  centerValue,
  centerLabel,
  trackColor = '#F4F6F8',
  className,
}) => {
  const total = segments.reduce((sum, segment) => sum + Math.max(0, Number(segment.value) || 0), 0);
  const radius = Math.max(0, (size - thickness) / 2 - 2);
  const circumference = 2 * Math.PI * radius;
  const activeSegments = segments.filter(segment => (Number(segment.value) || 0) > 0);
  let accumulatedOffset = 0;

  return (
    <div
      className={`relative inline-flex shrink-0 items-center justify-center ${className || ''}`}
      style={{ width: size, height: size }}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label="Diagram lingkaran status kehadiran"
      >
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke={trackColor} strokeWidth={thickness} />
        {activeSegments.map(segment => {
          const segmentValue = Number(segment.value) || 0;
          const dashLength = total > 0 ? (segmentValue / total) * circumference : 0;
          const dash = Math.max(dashLength - 2, 0.5);
          const segmentOffset = accumulatedOffset;
          accumulatedOffset += dashLength;

          return (
            <circle
              key={segment.label}
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={segment.color}
              strokeWidth={thickness}
              strokeDasharray={`${dash} ${circumference - dash}`}
              strokeDashoffset={segmentOffset}
              transform={`rotate(-90 ${size / 2} ${size / 2})`}
            >
              <title>{`${segment.label}: ${segmentValue}`}</title>
            </circle>
          );
        })}
      </svg>
      {(centerValue !== undefined || centerLabel) && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-0.5 text-center">
          {centerValue !== undefined && (
            <span className="text-2xl font-bold tabular-nums leading-none text-[#123B59]">{centerValue}</span>
          )}
          {centerLabel && (
            <span className="text-[9px] font-bold uppercase tracking-[0.12em] text-[#6F7F8D]">{centerLabel}</span>
          )}
        </div>
      )}
    </div>
  );
};
