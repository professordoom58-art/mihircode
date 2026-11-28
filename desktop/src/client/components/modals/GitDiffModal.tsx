import React, { useEffect, useMemo, useState } from 'react';
import { AppIcon } from '../ui/AppIcon';
import { useApp } from '../../store';
import { api } from '../../lib/api';
import { diffLineClass } from '../../lib/format';
import { Button, EmptyHint, Modal } from '../ui';
import type { GitInfo } from '../../../shared/types';

export default function GitDiffModal() {
  const { ui, setUi, activeId, activeSession, toast } = useApp();
  const [diff, setDiff] = useState('');
  const [git, setGit] = useState<GitInfo | null>(null);
  const [busy, setBusy] = useState(false);

  const open = ui.gitView;

  const load = () => {
    if (!activeId) return;
    setBusy(true);
    void Promise.all([api.diff(activeId), api.git(activeId)])
      .then(([diffResult, gitResult]) => {
        setDiff(diffResult.diff);
        setGit(gitResult);
      })
      .catch(() => toast('Could not read the diff.', 'error'))
      .finally(() => setBusy(false));
  };

  useEffect(() => {
    if (open) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeId]);

  const lines = useMemo(() => diff.split('\n').slice(0, 2500), [diff]);

  return (
    <Modal
      open={open}
      onClose={() => setUi({ gitView: false })}
      title="Git diff"
      subtitle={
        activeSession
          ? git?.isRepo
            ? `${git.branch} · +${git.added} -${git.removed} · ${git.files.length} file(s)`
            : 'Not a git repository'
          : 'Open a session first'
      }
      width={880}
      footer={
        <>
          <Button variant="ghost" onClick={load} disabled={!activeId}>
            <AppIcon motion="refresh" size={16} active={busy} /> Refresh
          </Button>
          <Button variant="ghost" onClick={() => setUi({ gitView: false })}>
            Close
          </Button>
        </>
      }
    >
      {!activeId && <EmptyHint>Select a session to inspect its working tree.</EmptyHint>}

      {activeId && git && !git.isRepo && (
        <EmptyHint>
          <span className="">{activeSession?.workspacePath}</span>
          <br />
          is not a git repository, so there is no diff to show.
        </EmptyHint>
      )}

      {activeId && git?.isRepo && (
        <>
          <div className="mb-3 flex items-center gap-2 text-[12px] text-muted">
            <AppIcon name="GitBranch" size={16} />
            <span className="text-[var(--text-primary)]">{git.branch}</span>
            {git.ahead > 0 && <span className="text-dim">ahead {git.ahead}</span>}
            {git.behind > 0 && <span className="text-dim">behind {git.behind}</span>}
          </div>

          {git.files.length > 0 && (
            <div className="mb-3 max-h-[120px] overflow-y-auto rounded-lg border border-[color:var(--border-subtle)] bg-[var(--bg-control)] p-2">
              {git.files.map((file) => (
                <div
                  key={file.path}
                  className="flex items-center gap-2 py-[2px] text-[12px]"
                >
                  <span className="min-w-0 flex-1 truncate text-[var(--text-secondary)]">{file.path}</span>
                  <span className="shrink-0 text-add">+{file.added}</span>
                  <span className="shrink-0 text-del">-{file.removed}</span>
                </div>
              ))}
            </div>
          )}

          {lines.length === 0 || !diff.trim() ? (
            <EmptyHint>No uncommitted changes.</EmptyHint>
          ) : (
            <pre className="max-h-[46vh] overflow-auto rounded-lg border border-[color:var(--border-subtle)] bg-[var(--bg-recessed)] p-3 text-[12px] leading-[1.55]">
              {lines.map((line, index) => (
                <div key={index} className={diffLineClass(line)}>
                  {line || ' '}
                </div>
              ))}
            </pre>
          )}
        </>
      )}
    </Modal>
  );
}
