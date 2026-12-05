import { useState } from 'react';

interface AvatarProps {
  src?: string | null;
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  hasRing?: boolean;
  isActive?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'h-7 w-7 text-xs',
  sm: 'h-9 w-9 text-xs',
  md: 'h-12 w-12 text-sm',
  lg: 'h-14 w-14 text-base',
  xl: 'h-20 w-20 text-xl',
};

export function Avatar({
  src,
  name,
  size = 'md',
  hasRing = false,
  isActive = false,
  className = '',
}: AvatarProps) {
  const [imgError, setImgError] = useState(false);

  const initials = (name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('') || '?';

  const showImg = Boolean(src && !imgError);

  return (
    <div
      className={`relative inline-flex shrink-0 items-center justify-center rounded-full ${
        hasRing
          ? 'p-[2px] bg-gradient-to-tr from-sky-400 via-pink-400 to-rose-400'
          : ''
      } ${className}`}
    >
      <div
        className={`${SIZE_CLASSES[size]} relative overflow-hidden rounded-full bg-sky-100 dark:bg-stone-800 flex items-center justify-center font-semibold text-slate-800 dark:text-stone-200 ${
          hasRing ? 'ring-2 ring-white dark:ring-[#120D10]' : ''
        }`}
      >
        {showImg ? (
          <img
            src={src!}
            alt={`${name} avatar`}
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <span aria-hidden="true">{initials}</span>
        )}
      </div>
      {isActive && (
        <span
          aria-label="Active now"
          title="Active now"
          className="absolute bottom-0 right-0 h-3 w-3 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#120D10]"
        />
      )}
    </div>
  );
}
