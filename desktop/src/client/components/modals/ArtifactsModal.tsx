import React, { useEffect, useState } from 'react';
import { AppIcon } from '../ui/AppIcon';
import { useApp } from '../../store';
import { api } from '../../lib/api';
import { copyText, timeAgo } from '../../lib/format';
import { Button, EmptyHint, Modal } from '../ui';
import type { Artifact } from '../../../shared/types';

export default function ArtifactsModal() {
  const { ui, setUi, activeId, activeSession, toast } = useApp();
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);

  const open = ui.artifacts;

  useEffect(() => {
    if (!open) return;
    api
      .artifacts(activeId ?? undefined)
      .then(setArtifacts)
      .catch(() => toast('Could not load artifacts.', 'error'));
  }, [open, activeId, toast]);

  return (
    <Modal
      open={open}
      onClose={() => setUi({ artifacts: false })}
      title="Artifacts"
      subtitle={activeSession ? `Files touched in “${activeSession.title}”` : 'Files touched across all sessions'}
      width={620}
      footer={
        activeSession ? (
          <Button
            variant="ghost"
            onClick={() => {
              void window.hfcode?.openPath(activeSession.workspacePath);
              setUi({ artifacts: false });
            }}
          >
            <AppIcon name="FolderOpen" size={16} /> Open workspace
          </Button>
        ) : undefined
      }
    >
      {artifacts.length === 0 && (
        <EmptyHint>
          No file changes recorded yet.
          <br />
          Diffs are captured automatically after every agent turn.
        </EmptyHint>
      )}

      <div className="space-y-1">
        {artifacts.map((artifact) => (
          <div
            key={artifact.id}
            className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 hover:bg-[var(--bg-control-hover)]"
          >
            <AppIcon name="FileCode" size={16} muted />
            <button
              type="button"
              onClick={async () => {
                const ok = await copyText(artifact.path);
                toast(ok ? 'Path copied.' : 'Copy failed.', ok ? 'info' : 'error');
              }}
              className="min-w-0 flex-1 truncate text-left text-[12px] text-[var(--text-primary)] hover:underline"
              title={artifact.path}
            >
              {artifact.path}
            </button>
            <span className="shrink-0 text-[12px] text-add">+{artifact.added}</span>
            <span className="shrink-0 text-[12px] text-del">-{artifact.removed}</span>
            <span className="w-[62px] shrink-0 text-right text-[12px] text-dim">
              {timeAgo(artifact.createdAt)}
            </span>
          </div>
        ))}
      </div>
    </Modal>
  );
}
