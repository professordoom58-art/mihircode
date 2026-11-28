import React, { useState } from 'react';
import { AppIcon } from '../ui/AppIcon';
import { useApp } from '../../store';
import { Button, IconButton, Modal } from '../ui';

export default function PreviewModal() {
  const { ui, setUi, activeSession } = useApp();
  const [url, setUrl] = useState('http://localhost:3000');
  const [loaded, setLoaded] = useState('http://localhost:3000');
  const [nonce, setNonce] = useState(0);

  const open = ui.preview;

  const go = () => {
    const clean = url.trim();
    if (!clean) return;
    const normalized = /^https?:\/\//i.test(clean) ? clean : `http://${clean}`;
    setUrl(normalized);
    setLoaded(normalized);
    setNonce((value) => value + 1);
  };

  return (
    <Modal
      open={open}
      onClose={() => setUi({ preview: false })}
      title="Preview"
      subtitle={activeSession ? activeSession.workspacePath : 'Local web view'}
      width={980}
      footer={
        <>
          <Button variant="ghost" onClick={() => window.open(loaded, '_blank')}>
            <AppIcon name="ExternalLink" size={16} /> Open externally
          </Button>
          <Button variant="ghost" onClick={() => setUi({ preview: false })}>
            Close
          </Button>
        </>
      }
    >
      <div className="mb-2 flex items-center gap-2">
        <input
          value={url}
          spellCheck={false}
          onChange={(event) => setUrl(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') go();
          }}
          className="flex-1 rounded-lg border border-[#333333] bg-[var(--bg-control-active)] px-3 py-2 text-[12px] text-ink outline-none focus:border-[color:var(--border-subtle)]"
        />
        <Button variant="default" onClick={go}>
          Go
        </Button>
        <IconButton title="Reload" onClick={() => setNonce((value) => value + 1)}>
          <AppIcon motion="refresh" size={16} />
        </IconButton>
      </div>

      <div className="overflow-hidden rounded-lg border border-[color:var(--border-subtle)] bg-white">
        <iframe
          key={`${loaded}-${nonce}`}
          src={loaded}
          title="Preview"
          className="h-[56vh] w-full border-0 bg-white"
        />
      </div>
    </Modal>
  );
}
