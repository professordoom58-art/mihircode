import React from 'react';
import type { Icon, IconWeight } from '@phosphor-icons/react';
import {
  ArrowBendDownLeft,
  ArrowDown,
  ArrowDownRight,
  ArrowSquareOut,
  ArrowUp,
  ArrowUpRight,
  ArrowsClockwise,
  Broadcast,
  CaretDown,
  CaretRight,
  Check,
  CheckCircle,
  CircleNotch,
  Copy,
  CornersIn,
  Cpu,
  Desktop,
  DotsSixVertical,
  DotsThree,
  Eraser,
  FileCode,
  Files,
  FloppyDisk,
  Folder,
  FolderOpen,
  FolderPlus,
  Gear,
  GitBranch,
  GitDiff,
  Globe,
  LinkSimple,
  MagnifyingGlass,
  Microphone,
  Minus,
  Package,
  PaperPlaneTilt,
  Paperclip,
  PencilSimple,
  Plug,
  Plus,
  Pulse,
  PushPin,
  ShareNetwork,
  ShieldCheck,
  SidebarSimple,
  Square,
  Terminal,
  Trash,
  WarningCircle,
  WifiHigh,
  X,
} from '@phosphor-icons/react';
import { cn } from '../../lib/format';

/** Phosphor equivalents for every icon name used across the UI. */
const ICONS: Record<string, Icon> = {
  // lowercase + legacy SF keys
  folder: Folder,
  folderOpen: FolderOpen,
  folderPlus: FolderPlus,
  files: Files,
  terminal: Terminal,
  gitBranch: GitBranch,
  gitCompare: GitDiff,
  sidebarLeft: SidebarSimple,
  sidebarRight: SidebarSimple,
  plus: Plus,
  minus: Minus,
  paperclip: Paperclip,
  arrowUp: ArrowUp,
  arrowUpRight: ArrowUpRight,
  arrowDown: ArrowDown,
  arrowDownRight: ArrowDownRight,
  cornerDownLeft: ArrowBendDownLeft,
  paperplane: PaperPlaneTilt,
  cpu: Cpu,
  network: ShareNetwork,
  plug: Plug,
  checkmark: Check,
  checkmarkCircle: CheckCircle,
  xmark: X,
  chevronDown: CaretDown,
  chevronRight: CaretRight,
  search: MagnifyingGlass,
  moreH: DotsThree,
  pin: PushPin,
  pencil: PencilSimple,
  trash: Trash,
  copy: Copy,
  refresh: ArrowsClockwise,
  gear: Gear,
  wifi: WifiHigh,
  link: LinkSimple,
  save: FloppyDisk,
  globe: Globe,
  monitor: Desktop,
  mic: Microphone,
  square: Square,
  cornersIn: CornersIn,
  shield: ShieldCheck,
  package: Package,
  grip: DotsSixVertical,
  eraser: Eraser,
  alert: WarningCircle,

  // PascalCase names kept for older call sites
  Folder: Folder,
  FolderClosed: Folder,
  FolderOpen: FolderOpen,
  FolderPlus: FolderPlus,
  Files: Files,
  Terminal: Terminal,
  GitBranch: GitBranch,
  GitCompare: GitDiff,
  PanelLeft: SidebarSimple,
  PanelRight: SidebarSimple,
  Plus: Plus,
  Paperclip: Paperclip,
  ArrowUp: ArrowUp,
  ArrowUpRight: ArrowUpRight,
  ArrowDown: ArrowDown,
  Minus: Minus,
  ArrowDownRight: ArrowDownRight,
  CornerDownLeft: ArrowBendDownLeft,
  Check: Check,
  CheckCircle2: CheckCircle,
  X: X,
  ChevronDown: CaretDown,
  ChevronRight: CaretRight,
  Search: MagnifyingGlass,
  MoreHorizontal: DotsThree,
  Pin: PushPin,
  Pencil: PencilSimple,
  Trash2: Trash,
  Copy: Copy,
  RefreshCw: ArrowsClockwise,
  Settings: Gear,
  Wifi: WifiHigh,
  Link2: LinkSimple,
  Save: FloppyDisk,
  Globe: Globe,
  Monitor: Desktop,
  Mic: Microphone,
  Square: Square,
  CornersIn: CornersIn,
  ShieldQuestion: ShieldCheck,
  Package: Package,
  Grip: DotsSixVertical,
  Eraser: Eraser,
  FileCode: FileCode,
  ExternalLink: ArrowSquareOut,
  AlertCircle: WarningCircle,
};

const MOTION: Record<string, Icon> = {
  settings: Gear,
  refresh: ArrowsClockwise,
  loading2: CircleNotch,
  activity: Pulse,
  copy: Copy,
  trash2: Trash,
  searchToX: MagnifyingGlass,
  radioButton: Broadcast,
  arrowDown: CaretDown,
};

export type MotionIconName = keyof typeof MOTION;

export interface AppIconProps {
  /** Static glyph name from the Phosphor registry. */
  name?: string;
  /** Live/interactive variant; animates only while `active`. */
  motion?: MotionIconName;
  size?: number;
  className?: string;
  /** Loops the spinner/pulse while true. Never animates at rest. */
  active?: boolean;
  /** Metadata icons: #A3A3A3 instead of the bright default. */
  muted?: boolean;
  /** Explicit color override (status/error glyphs). */
  color?: string;
  /** Accepted for compatibility; Phosphor handles hover/click natively. */
  interaction?: string;
  title?: string;
  onClick?: (event: React.MouseEvent<HTMLElement>) => void;
}

/**
 * One icon component for the whole app.
 *
 * Phosphor regular weight at a clamped 15–18px keeps stroke thickness and
 * brightness identical everywhere: #D4D4D4 by default, #FFFFFF on hover/active.
 */
export function AppIcon({
  name,
  motion,
  size = 17,
  className,
  active = false,
  muted = false,
  color,
  title,
  onClick,
}: AppIconProps) {
  const Glyph = (motion ? MOTION[motion] : name ? ICONS[name] : undefined) ?? WarningCircle;
  const px = Math.max(15, Math.min(18, Math.round(size)));
  const weight: IconWeight = 'regular';
  const mirrored = name === 'sidebarRight' || name === 'PanelRight';
  const spinning = active && (motion === 'refresh' || motion === 'loading2');
  const pulsing = active && (motion === 'activity' || motion === 'radioButton');

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center align-middle transition-colors',
        !color && (muted ? 'text-[var(--text-secondary)]' : 'text-[var(--text-primary)] hover:text-[var(--text-primary)]'),
        active && !color && !muted && 'text-[var(--text-primary)]',
        className,
      )}
      style={{ width: px, height: px, color }}
      title={title}
      onClick={onClick}
    >
      <Glyph
        size={px}
        weight={weight}
        className={cn(mirrored && '-scale-x-100', spinning && 'animate-spin', pulsing && 'animate-pulse')}
        aria-hidden={title ? undefined : true}
      />
    </span>
  );
}

export default AppIcon;
