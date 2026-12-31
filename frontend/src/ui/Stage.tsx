import type { CSSProperties, ReactNode } from 'react';
import lastArt from '../assets/fields/last.webp';
import scoreArt from '../assets/fields/score.webp';
import timeArt from '../assets/fields/time.webp';
import timeLabelArt from '../assets/fields/time-label.webp';
import winnerArt from '../assets/fields/winner.webp';
import tableArt from '../assets/table.webp';

/** The lit fields of the table: picture, then x, y, width and height in the 960x540 table picture. */
const FIELDS = {
  score: [scoreArt, 15, 54.3, 187.7, 39.7],
  time: [timeArt, 14.7, 175.7, 190.3, 43],
  winner: [winnerArt, 759.3, 55.7, 186.3, 43],
  last: [lastArt, 752.7, 174.7, 196, 46.7],
} as const;
export const tablePictures = [tableArt, scoreArt, timeArt, timeLabelArt, winnerArt, lastArt];
/** One lit field with its value. It keeps its shape where the table picture is stretched taller. */
export function Field({ name, children }: { name: keyof typeof FIELDS; children?: ReactNode }) {
  const [art, x, y, w, h] = FIELDS[name];
  return (
    <>
      {name === 'time' && <img className="at pointer-events-none max-w-none" style={{ '--x': 66, '--y': 147, '--w': 70, '--h': 30.33 } as CSSProperties} src={timeLabelArt} alt="" draggable={false} />}
      <div className="field at art" style={{ '--x': x, '--y': y, '--w': w, '--h': h, backgroundImage: `url(${art})` } as CSSProperties} data-testid={`field-${name}`}>
        {children}
      </div>
    </>
  );
}

/** Full-screen page that is always horizontal, even on a phone held upright. */
export const Stage = ({ children, className = '', ...rest }: { children: ReactNode; className?: string; onClick?: () => void }) => (
  <div className={`stage ${className}`} {...rest}>
    {children}
  </div>
);

/** The table's picture while the real one connects, so the game opens straight away. Only a lost connection is put into words. */
export const TablePicture = ({ message }: { message?: string }) => (
  <div className="table art" style={{ backgroundImage: `url(${tableArt})` }}>
    {(Object.keys(FIELDS) as (keyof typeof FIELDS)[]).map((name) => (
      <Field key={name} name={name} />
    ))}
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
