import { forwardRef, type ButtonHTMLAttributes } from 'react';

/**
 * Native button for ASTRO's custom actions. Forwards ref and every prop so it can be
 * used as a Video.js Tooltip/Popover/Menu trigger via `render`.
 * Callers must provide `aria-label` (the visible content is an icon).
 */
export const HudButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement>>(
  function HudButton({ type = 'button', ...props }, ref) {
    return <button ref={ref} type={type} {...props} />;
  },
);
