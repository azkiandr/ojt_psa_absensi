import React, { useMemo, useState } from 'react';

const DEFAULT_AVATAR_MARKERS = [
  'photo-1534528741775-53994a69daeb', // default mentor template
  'photo-1535713875002-d1d0cf377fde', // default trainee template
  'ui-avatars.com/api',
];

export function isCustomAvatar(url?: string | null): boolean {
  const value = String(url || '').trim();
  if (!value) return false;
  return !DEFAULT_AVATAR_MARKERS.some(marker => value.includes(marker));
}

function getInitials(name?: string | null): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function colorForName(name?: string | null): string {
  const palette = ['#28618F', '#1F7A4D', '#B05C1A', '#7A4FB0', '#0F766E', '#A23E63', '#3B6B8F', '#6B5C1F'];
  const text = String(name || '');
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  return palette[hash % palette.length];
}

interface AvatarProps {
  src?: string | null;
  name?: string | null;
  className?: string;
  textClassName?: string;
  alt?: string;
}

export const Avatar: React.FC<AvatarProps> = ({ src, name, className = '', textClassName = '', alt }) => {
  const [broken, setBroken] = useState(false);
  const showImage = isCustomAvatar(src) && !broken;
  const initials = useMemo(() => getInitials(name), [name]);
  const bg = useMemo(() => colorForName(name), [name]);

  if (showImage) {
    return (
      <img
        src={String(src)}
        alt={alt || name || 'Avatar'}
        className={className}
        onError={() => setBroken(true)}
      />
    );
  }

  return (
    <div
      aria-label={alt || name || 'Avatar'}
      className={`flex items-center justify-center font-bold text-white select-none ${className}`}
      style={{ backgroundColor: bg }}
    >
      <span className={textClassName}>{initials}</span>
    </div>
  );
};
