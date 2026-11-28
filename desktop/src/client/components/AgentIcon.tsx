import React from 'react';
import { Terminal } from '@phosphor-icons/react';

interface AgentIconProps {
  agentId?: string;
  size?: number;
  className?: string;
}

/**
 * Distinct 24×24 monochrome marks for each CLI agent. The drawable area is
 * inset so every glyph has the same optical weight at 14–16px.
 */
export function AgentIcon({ agentId, size = 16, className }: AgentIconProps) {
  const id = (agentId ?? '').toLowerCase();
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    xmlns: 'http://www.w3.org/2000/svg',
    className,
    'aria-hidden': true,
  } as const;

  switch (id) {
    case 'opencode':
      return (
        <svg {...common}>
          <rect x="3.5" y="3.5" width="17" height="17" rx="2" stroke="currentColor" strokeWidth="2" />
          <rect x="8" y="8" width="8" height="8" fill="currentColor" />
        </svg>
      );

    case 'free-pi':
      return (
        <svg {...common}>
          <path
            d="M4.5 7.5h15M9 7.5v10.5M16 7.5v10.5M9 12c0 3.6-1.7 5.2-4 5.7M16 12c0 4 1.8 5.2 4 5.7"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'perch':
      return (
        <svg {...common}>
          <path
            d="M5 19h15M8.5 19c-.7-2.5-.2-4.7 1.6-6.2 2.1-1.7 5.1-1.8 7.4-.2l1.5 1.1-2.9.8-1.5 2.2c-.8 1.2-2 2-3.6 2H8.5Z"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <path d="M15.8 10.5 17 7l2.5 2.3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="14.2" cy="11.4" r="0.9" fill="currentColor" />
        </svg>
      );

    case 'freebuff':
      return (
        <svg {...common}>
          <path
            d="M12 3.5 20 7v5.4c0 4.2-3.2 6.9-8 8.1-4.8-1.2-8-3.9-8-8.1V7l8-3.5Z"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinejoin="round"
          />
          <path d="m13.4 7.2-4.6 6h3.1l-1.3 4 4.8-6.3h-3.2l1.2-3.7Z" fill="currentColor" />
        </svg>
      );

    case 'freecode':
      return (
        <svg {...common}>
          <path
            d="m9 7-5 5 5 5M15 7l5 5-5 5M13 5l-2 14"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'clixad':
      return (
        <svg {...common}>
          <path d="m6 6 12 12M18 6 6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="6" cy="6" r="2.2" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <circle cx="18" cy="6" r="2.2" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <circle cx="6" cy="18" r="2.2" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <circle cx="18" cy="18" r="2.2" fill="none" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      );

    default:
      return <Terminal size={size} className={className} weight="regular" />;
  }
}

export default AgentIcon;
