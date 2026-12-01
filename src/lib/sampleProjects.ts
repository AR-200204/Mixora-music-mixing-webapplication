import type { ProjectSummary } from '@/types/project';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * Sample projects shown on the dashboard so new users can see what Mixora
 * looks like with content. They are clearly labelled as samples in the UI
 * and cannot be edited or deleted.
 */
export function createSampleProjects(now: number = Date.now()): ProjectSummary[] {
  const base = (p: Omit<ProjectSummary, 'isSample' | 'createdAt'> & { createdAgo: number }): ProjectSummary => {
    const { createdAgo, ...rest } = p;
    return { ...rest, createdAt: now - createdAgo, isSample: true };
  };

  return [
    base({
      id: 'sample-summer-road-trip',
      name: 'Summer Road Trip Mix',
      updatedAt: now - 2 * HOUR,
      createdAgo: 3 * DAY,
      durationSec: 1_934,
      trackCount: 2,
      clipCount: 9,
      accent: 'cyan',
      waveSeed: 11,
    }),
    base({
      id: 'sample-wedding-entrance',
      name: 'Wedding Entrance Medley',
      updatedAt: now - 1 * DAY - 3 * HOUR,
      createdAgo: 6 * DAY,
      durationSec: 312,
      trackCount: 3,
      clipCount: 5,
      accent: 'violet',
      waveSeed: 27,
    }),
    base({
      id: 'sample-workout-hiit',
      name: 'Workout HIIT 45',
      updatedAt: now - 3 * DAY,
      createdAgo: 12 * DAY,
      durationSec: 2_712,
      trackCount: 1,
      clipCount: 14,
      accent: 'blue',
      waveSeed: 42,
    }),
    base({
      id: 'sample-lofi-study',
      name: 'Late Night Lo-fi Study',
      updatedAt: now - 9 * DAY,
      createdAgo: 20 * DAY,
      durationSec: 3_605,
      trackCount: 2,
      clipCount: 18,
      accent: 'purple',
      waveSeed: 63,
    }),
  ];
}
