import { Info } from 'lucide-react';

/** Explains that sample projects are previews, not user data. */
export function SampleNotice() {
  return (
    <div className="mb-5 flex items-start gap-3 rounded-xl border border-amber-300/15 bg-amber-400/[0.06] px-4 py-3 text-sm text-amber-100/90">
      <Info className="mt-0.5 size-4 shrink-0 text-amber-300" aria-hidden />
      <p>
        These are <strong className="font-semibold">sample projects</strong> to show what Mixora looks like. They are
        previews only and can't be edited.
      </p>
    </div>
  );
}
