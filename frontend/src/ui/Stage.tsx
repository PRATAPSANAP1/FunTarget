import type { CSSProperties, ReactNode } from 'react';
import tableArt from '../assets/table.webp';

/** Full-screen page that is always horizontal, even on a phone held upright. */
export const Stage = ({ children, className = '', ...rest }: { children: ReactNode; className?: string; onClick?: () => void }) => (
  <div className={`stage ${className}`} {...rest}>
    {children}
  </div>
);

/** The table's picture while the real one connects, so the game opens straight away. Only a lost connection is put into words. */
export const TablePicture = ({ message }: { message?: string }) => (
  <div className="table art" style={{ backgroundImage: `url(${tableArt})` }}>
    {message && (
      <p className="at text serif [overflow-x:clip]" style={{ '--x': 163, '--y': 516, '--w': 634, '--h': 20, '--s': 19 } as CSSProperties} role="status">
        {message}
      </p>
    )}
  </div>
);
export const OpeningTable = () => (
  <Stage className="table-bg">
    <TablePicture />
  </Stage>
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
