import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { Clock, FileAudio, FolderOpen, Layers, Lock, Pencil, Timer, Trash2 } from 'lucide-react';
import { Dialog } from '@/components/common/Dialog';
import { Button } from '@/components/common/Button';
import { Badge } from '@/components/common/Badge';
import { TextField } from '@/components/common/TextField';
import { SaveStatusIndicator } from '@/components/common/SaveStatusIndicator';
import { Waveform } from '@/components/common/Waveform';
import { useProjects } from '@/hooks/useProjects';
import { useToast } from '@/hooks/useToast';
import { accentStyles } from '@/lib/accents';
import { formatDateTime, formatDuration, formatRelativeDate, pluralize } from '@/lib/format';
import { PROJECT_NAME_MAX, validateProjectName } from '@/lib/projectName';
import { cn } from '@/lib/cn';

interface ProjectDetailsDialogProps {
  projectId: string | null;
  onClose: () => void;
}

type View = 'details' | 'rename' | 'confirm-delete';

export function ProjectDetailsDialog({ projectId, onClose }: ProjectDetailsDialogProps) {
  const navigate = useNavigate();
  const { getProject, renameProject, deleteProject, saveStatus } = useProjects();
  const { notify } = useToast();
  const project = projectId ? getProject(projectId) : undefined;

  // The parent renders this dialog with `key={projectId}`, so local state resets per project.
  const [view, setView] = useState<View>('details');
  const [draftName, setDraftName] = useState(project?.name ?? '');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | undefined>(undefined);

  if (!project) return null;

  const accent = accentStyles[project.accent];
  const renameError = validateProjectName(draftName);

  const onRename = async (e: FormEvent) => {
    e.preventDefault();
    if (renameError) return;
    setBusy(true);
    setActionError(undefined);
    try {
      await renameProject(project.id, draftName);
      notify({ tone: 'success', title: 'Project renamed', description: `Now called "${draftName.trim()}".` });
      setView('details');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to rename project.');
    } finally {
      setBusy(false);
    }
  };

  const onDelete = async () => {
    setBusy(true);
    setActionError(undefined);
    try {
      const deletedName = project.name;
      await deleteProject(project.id);
      notify({ tone: 'success', title: 'Project deleted', description: `"${deletedName}" was removed.` });
      onClose();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to delete project.');
    } finally {
      setBusy(false);
    }
  };

  const onOpenProjectWorkspace = () => {
    onClose();
    navigate(`/dashboard/projects/${project.id}`);
  };

  const stats = [
    { icon: Timer, label: 'Duration', value: formatDuration(project.durationSec) },
    { icon: Layers, label: 'Tracks', value: pluralize(project.trackCount, 'track') },
    { icon: FileAudio, label: 'Clips', value: pluralize(project.clipCount, 'clip') },
    { icon: Clock, label: 'Last modified', value: formatRelativeDate(project.updatedAt) },
  ];

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={project.name}
      description={project.isSample ? 'Sample project · preview only' : `Created ${formatDateTime(project.createdAt)}`}
    >
      {/* Preview */}
      <div className={cn('relative h-28 overflow-hidden rounded-xl bg-gradient-to-br ring-1 ring-white/10', accent.gradient)}>
        <div className="absolute inset-0 bg-ink-900/40" />
        <div className="absolute inset-x-5 top-1/2 h-16 -translate-y-1/2">
          {project.durationSec > 0 ? (
            <Waveform seed={project.waveSeed} bars={120} from={accent.fill} to="#22d3ee" />
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-fg-muted">
              No audio yet — this project is empty.
            </div>
          )}
        </div>
        {project.isSample ? (
          <Badge tone="amber" className="absolute top-3 left-3">
            Sample
          </Badge>
        ) : (
          <div className="absolute top-3 right-3">
            <SaveStatusIndicator status={saveStatus} />
          </div>
        )}
      </div>

      <dl className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {stats.map(({ icon: Icon, label, value }) => (
          <div key={label} className="rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/5">
            <dt className="flex items-center gap-1.5 text-[11px] font-medium text-fg-subtle">
              <Icon className="size-3.5" aria-hidden /> {label}
            </dt>
            <dd className="mt-1 text-sm font-semibold text-fg">{value}</dd>
          </div>
        ))}
      </dl>

      {actionError && (
        <p role="alert" className="mt-4 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
          {actionError}
        </p>
      )}

      {view === 'rename' && (
        <form onSubmit={(e) => void onRename(e)} className="mt-5 rounded-xl bg-white/[0.03] p-4 ring-1 ring-white/5" noValidate>
          <TextField
            label="New name"
            value={draftName}
            maxLength={PROJECT_NAME_MAX}
            autoFocus
            disabled={busy}
            onChange={(e) => setDraftName(e.target.value)}
            error={renameError}
          />
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setView('details')} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={busy || Boolean(renameError)}>
              {busy ? 'Saving…' : 'Save name'}
            </Button>
          </div>
        </form>
      )}

      {view === 'confirm-delete' && (
        <div className="mt-5 rounded-xl bg-rose-500/[0.07] p-4 ring-1 ring-rose-400/20">
          <p className="text-sm font-semibold text-rose-100">Delete this project?</p>
          <p className="mt-1 text-sm text-fg-muted">
            This permanently removes "{project.name}" from your browser's local storage.
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setView('details')} disabled={busy}>
              Keep project
            </Button>
            <Button
              variant="danger"
              size="sm"
              leftIcon={<Trash2 className="size-4" />}
              onClick={() => void onDelete()}
              disabled={busy}
            >
              {busy ? 'Deleting…' : 'Delete'}
            </Button>
          </div>
        </div>
      )}

      {/* Actions */}
      <div className="mt-6 flex flex-col-reverse gap-3 border-t border-white/5 pt-5 sm:flex-row sm:items-center sm:justify-between">
        {project.isSample ? (
          <p className="flex items-center gap-2 text-xs text-fg-subtle">
            <Lock className="size-3.5" /> Sample projects can't be changed or deleted.
          </p>
        ) : (
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Pencil className="size-4" />}
              onClick={() => {
                setDraftName(project.name);
                setView('rename');
              }}
              disabled={busy}
            >
              Rename
            </Button>
            <Button
              variant="ghost"
              size="sm"
              leftIcon={<Trash2 className="size-4" />}
              onClick={() => setView('confirm-delete')}
              disabled={busy}
            >
              Delete
            </Button>
          </div>
        )}
        <div className="flex flex-col items-stretch gap-1.5 sm:items-end">
          <Button leftIcon={<FolderOpen className="size-4" />} onClick={onOpenProjectWorkspace}>
            Open Project
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
