import React from 'react';

export function Mascot({ className }: { className?: string }) {
  const light = '#e9e2d6';
  const shade = '#d5ccbc';
  const dark = '#232323';
  const coral = '#d97757';

  return (
    <svg
      viewBox="0 0 16 16"
      width={44}
      height={44}
      className={className}
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      <rect x="7" y="0" width="2" height="1" fill={coral} />
      <rect x="7" y="1" width="2" height="1" fill={coral} />
      <rect x="2" y="3" width="2" height="2" fill={shade} />
      <rect x="12" y="3" width="2" height="2" fill={shade} />
      <rect x="3" y="4" width="10" height="8" fill={shade} />
      <rect x="4" y="5" width="8" height="6" fill={light} />
      <rect x="5" y="6" width="2" height="2" fill={dark} />
      <rect x="9" y="6" width="2" height="2" fill={dark} />
      <rect x="5" y="7" width="1" height="1" fill="#ffffff" opacity="0.85" />
      <rect x="9" y="7" width="1" height="1" fill="#ffffff" opacity="0.85" />
      <rect x="4" y="9" width="1" height="1" fill={coral} />
      <rect x="11" y="9" width="1" height="1" fill={coral} />
      <rect x="7" y="9" width="2" height="1" fill={shade} />
      <rect x="4" y="12" width="3" height="1" fill={shade} />
      <rect x="9" y="12" width="3" height="1" fill={shade} />
    </svg>
  );
}
