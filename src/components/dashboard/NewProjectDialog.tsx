import { useEffect, useRef, useState, type FormEvent } from 'react';
import { FolderPlus } from 'lucide-react';
import { Dialog } from '@/components/common/Dialog';
import { Button } from '@/components/common/Button';
import { TextField } from '@/components/common/TextField';
import { useProjects } from '@/hooks/useProjects';
import type { ProjectSummary } from '@/types/project';
import { validateProjectName, PROJECT_NAME_MAX } from '@/lib/projectName';

interface NewProjectDialogProps {
  open: boolean;
  onClose: () => void;
  onCreated: (project: ProjectSummary) => void;
}

const suggestions = ['Party Mix', 'Road Trip', 'Workout Mix', 'Wedding Medley', 'Chill Evening'];

export function NewProjectDialog({ open, onClose, onCreated }: NewProjectDialogProps) {
  const { createProject } = useProjects();
  const [name, setName] = useState('');
  const [touched, setTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | undefined>(undefined);
  const inputRef = useRef<HTMLInputElement>(null);

  // Reset the form each time the dialog opens.
  useEffect(() => {
    if (open) {
      setName('');
      setTouched(false);
      setSubmitting(false);
      setSubmitError(undefined);
    }
  }, [open]);

  const validationError = validateProjectName(name);
  const displayedError = submitError ?? (touched ? validationError : undefined);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    setSubmitError(undefined);
    if (validationError) {
      inputRef.current?.focus();
      return;
    }

    setSubmitting(true);
    try {
      const project = await createProject({ name });
      onCreated(project);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to create project in browser storage.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Create a new project"
      description="Give your mix a name. It will be saved automatically in your browser."
      icon={<FolderPlus className="size-5" />}
      initialFocusRef={inputRef}
    >
      <form onSubmit={(e) => void onSubmit(e)} noValidate>
        <TextField
          ref={inputRef}
          label="Project name"
          placeholder="e.g. Summer Party Mix"
          value={name}
          maxLength={PROJECT_NAME_MAX}
          autoComplete="off"
          disabled={submitting}
          onChange={(e) => {
            setName(e.target.value);
            if (submitError) setSubmitError(undefined);
          }}
          onBlur={() => setTouched(true)}
          error={displayedError}
          trailing={`${name.length}/${PROJECT_NAME_MAX}`}
        />

        <div className="mt-4">
          <p className="mb-2 text-xs font-medium text-fg-subtle">Need inspiration?</p>
          <div className="flex flex-wrap gap-2">
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                disabled={submitting}
                onClick={() => {
                  setName(s);
                  setSubmitError(undefined);
                  inputRef.current?.focus();
                }}
                className="rounded-full bg-white/[0.05] px-3 py-1.5 text-xs text-fg-muted ring-1 ring-white/10 transition ring-inset hover:bg-violet-500/15 hover:text-violet-100 hover:ring-violet-400/30"
              >
                {s}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-8 flex justify-end gap-3">
          <Button variant="ghost" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" disabled={submitting || (touched && Boolean(validationError))}>
            {submitting ? 'Creating…' : 'Create Project'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
