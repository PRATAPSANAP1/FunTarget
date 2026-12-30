import type { ReactNode } from 'react';

/** Full-screen page that is always horizontal, even on a phone held upright. */
export const Stage = ({ children, className = '', ...rest }: { children: ReactNode; className?: string; onClick?: () => void }) => (
  <div className={`stage ${className}`} {...rest}>
    {children}
  </div>
);

let asked = false;
/** Hides the browser bars and, on phones, holds the device in landscape. Must run inside a click. Once per sitting, so pressing Esc sticks. */
export async function goLandscape() {
  if (asked || document.fullscreenElement) return;
  asked = true;
  try {
    await document.documentElement.requestFullscreen();
    await (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape');
  } catch {
    /* not supported here: the stage turns itself instead */
  }
}

/** Brings the browser bars back for the ordinary pages. The next sitting may go full screen again. */
export async function leaveFullScreen() {
  asked = false;
  if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
}
