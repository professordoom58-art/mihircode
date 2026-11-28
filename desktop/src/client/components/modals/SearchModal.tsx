import React, { useEffect, useMemo, useState } from 'react';
import { AppIcon } from '../ui/AppIcon';
import { useApp } from '../../store';
import { api, type SearchHit } from '../../lib/api';
import { cn, timeAgo } from '../../lib/format';
import { Modal } from '../ui';

export default function SearchModal() {
  const { ui, setUi, selectSession } = useApp();
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [busy, setBusy] = useState(false);
  const [index, setIndex] = useState(0);

  const open = ui.search;

  useEffect(() => {
    if (!open) {
      setQuery('');
      setHits([]);
      setIndex(0);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const clean = query.trim();
    if (clean.length < 2) {
      setHits([]);
      setBusy(false);
      return;
    }
    setBusy(true);
    const timer = setTimeout(() => {
      api
        .search(clean)
        .then((results) => {
          setHits(results);
          setIndex(0);
          setBusy(false);
        })
        .catch(() => setBusy(false));
    }, 220);
    return () => clearTimeout(timer);
  }, [query, open]);

  const hint = useMemo(() => {
    if (busy) return 'Searching…';
    if (query.trim().length < 2) return 'Type at least two characters';
    if (hits.length === 0) return 'No matches';
    return `${hits.length} match${hits.length === 1 ? '' : 'es'}`;
  }, [busy, hits.length, query]);

  const choose = (hit: SearchHit) => {
    selectSession(hit.sessionId);
    setUi({ search: false });
  };

  return (
    <Modal open={open} onClose={() => setUi({ search: false })} title="Search" subtitle="Across every session in the local database" width={620}>
      <div className="relative mb-3">
        <AppIcon name="Search" size={16} className="absolute left-3 top-1/2 -translate-y-1/2" muted />
        <input
          autoFocus
          value={query}
          spellCheck={false}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setIndex((value) => Math.min(hits.length - 1, value + 1));
            }
            if (event.key === 'ArrowUp') {
              event.preventDefault();
              setIndex((value) => Math.max(0, value - 1));
            }
            if (event.key === 'Enter') {
              const hit = hits[index];
              if (hit) choose(hit);
            }
          }}
          placeholder="Search messages, commands, file names…"
          className="w-full rounded-lg border border-[#333333] bg-[var(--bg-control-active)] py-2.5 pl-9 pr-3 text-[12.5px] text-ink outline-none placeholder:text-dim focus:border-[color:var(--border-subtle)]"
        />
      </div>

      <div className="mb-2 text-[12px] text-dim">{hint}</div>

      <div className="space-y-1">
        {hits.map((hit, hitIndex) => (
          <button
            key={hit.id}
            type="button"
            onMouseEnter={() => setIndex(hitIndex)}
            onClick={() => choose(hit)}
            className={cn(
              'flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors',
              hitIndex === index ? 'bg-[var(--bg-control-active)]' : 'hover:bg-[var(--bg-control-active)]',
            )}
          >
            <span className="mt-[2px] shrink-0 rounded border border-[#3a3a3a] bg-[var(--bg-control)] px-1.5 py-[1px] text-[12px] uppercase text-muted">
              {hit.role}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <span className="truncate text-[12px] text-[var(--text-primary)]">{hit.title}</span>
                <span className="shrink-0 text-[12px] text-dim">{timeAgo(hit.createdAt)}</span>
              </span>
              <span className="mt-0.5 block truncate text-[12px] text-dim">{hit.snippet}</span>
            </span>
            {hitIndex === index && <AppIcon name="CornerDownLeft" size={15} className="mt-1" muted />}
          </button>
        ))}
      </div>
    </Modal>
  );
}
