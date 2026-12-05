export const EASE_OUT_EXPO = [0.16, 1, 0.3, 1] as const;

export const FAST_TRANSITION = {
  duration: 0.16,
  ease: EASE_OUT_EXPO,
} as const;

export const SMOOTH_TRANSITION = {
  duration: 0.22,
  ease: EASE_OUT_EXPO,
} as const;

export const SNAPPY_SPRING = {
  type: 'spring' as const,
  stiffness: 460,
  damping: 34,
  mass: 0.8,
} as const;

export const backdropVariants = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.18, ease: 'easeOut' as const } },
  exit: { opacity: 0, transition: { duration: 0.15, ease: 'easeIn' as const } },
};

export const modalSheetVariants = {
  initial: { opacity: 0, y: 18, scale: 0.975 },
  animate: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { duration: 0.24, ease: EASE_OUT_EXPO },
  },
  exit: {
    opacity: 0,
    y: 14,
    scale: 0.98,
    transition: { duration: 0.16, ease: 'easeIn' as const },
  },
};

export const fullScreenSheetVariants = {
  initial: { opacity: 0, y: 20, scale: 0.985 },
  animate: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { duration: 0.24, ease: EASE_OUT_EXPO },
  },
  exit: {
    opacity: 0,
    y: 16,
    scale: 0.985,
    transition: { duration: 0.16, ease: 'easeIn' as const },
  },
};

export const popoverDownVariants = {
  initial: { opacity: 0, y: -6, scale: 0.96 },
  animate: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { duration: 0.16, ease: EASE_OUT_EXPO },
  },
  exit: {
    opacity: 0,
    y: -4,
    scale: 0.96,
    transition: { duration: 0.12, ease: 'easeIn' as const },
  },
};

export const popoverUpVariants = {
  initial: { opacity: 0, y: 8, scale: 0.96 },
  animate: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { duration: 0.18, ease: EASE_OUT_EXPO },
  },
  exit: {
    opacity: 0,
    y: 6,
    scale: 0.96,
    transition: { duration: 0.12, ease: 'easeIn' as const },
  },
};

export const bannerSlideVariants = {
  initial: { opacity: 0, y: 8 },
  animate: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.18, ease: EASE_OUT_EXPO },
  },
  exit: {
    opacity: 0,
    y: 6,
    transition: { duration: 0.12, ease: 'easeIn' as const },
  },
};
