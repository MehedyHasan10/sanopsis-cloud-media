import {
  Activity,
  BarChart3,
  BookOpen,
  Building2,
  Cpu,
  Database,
  FileAudio,
  FileText,
  Film,
  FolderKanban,
  FolderTree,
  Gauge,
  HardDrive,
  History,
  Image as ImageIcon,
  Images,
  KeyRound,
  LayoutDashboard,
  ListChecks,
  ScrollText,
  Server,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Tags,
  TriangleAlert,
  Users,
  Wand2,
  Webhook,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { Permission } from '@cloudmedia/shared';

export interface NavItem {
  title: string;
  href: string;
  icon: LucideIcon;
  /** Keyboard shortcut hint (g + key). */
  shortcut?: string;
  /** Hidden when the user lacks this permission on the active project. */
  permission?: Permission;
  keywords?: string[];
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const DASHBOARD_NAV: NavGroup[] = [
  {
    label: 'Media',
    items: [
      { title: 'Overview', href: '/overview', icon: LayoutDashboard, shortcut: 'o', keywords: ['home', 'dashboard'] },
      { title: 'Media Library', href: '/media', icon: Images, shortcut: 'l', keywords: ['assets', 'files', 'library'] },
      { title: 'Images', href: '/images', icon: ImageIcon, keywords: ['photos', 'pictures'] },
      { title: 'Videos', href: '/videos', icon: Film, keywords: ['movies', 'clips'] },
      { title: 'Documents', href: '/documents', icon: FileText, keywords: ['pdf', 'office'] },
      { title: 'Audio', href: '/audio', icon: FileAudio, keywords: ['music', 'sound'] },
      { title: 'Folders', href: '/folders', icon: FolderTree, shortcut: 'f' },
    ],
  },
  {
    label: 'Create',
    items: [
      { title: 'Transformation Studio', href: '/studio', icon: Wand2, shortcut: 't', keywords: ['transform', 'resize', 'crop', 'edit'] },
      { title: 'AI Tools', href: '/ai', icon: Sparkles, keywords: ['tagging', 'ocr', 'caption', 'moderation', 'background'] },
    ],
  },
  {
    label: 'Develop',
    items: [
      { title: 'Projects', href: '/projects', icon: FolderKanban, shortcut: 'p', keywords: ['environments', 'domains'] },
      { title: 'Upload Presets', href: '/upload-presets', icon: SlidersHorizontal, keywords: ['presets'] },
      { title: 'API Keys', href: '/api-keys', icon: KeyRound, shortcut: 'k', keywords: ['credentials', 'secret', 'console', 'logs'] },
      { title: 'Webhooks', href: '/webhooks', icon: Webhook, keywords: ['events', 'notifications'] },
    ],
  },
  {
    label: 'Insights',
    items: [
      { title: 'Analytics', href: '/analytics', icon: BarChart3, shortcut: 'a', keywords: ['bandwidth', 'requests', 'reports', 'export'] },
      { title: 'Storage', href: '/storage', icon: HardDrive, keywords: ['quota', 'usage', 'disk'] },
      { title: 'Processing Jobs', href: '/jobs', icon: ListChecks, shortcut: 'j', keywords: ['queue', 'tasks'] },
    ],
  },
  {
    label: 'Organization',
    items: [
      { title: 'Team Members', href: '/team', icon: Users, keywords: ['members', 'invite', 'roles'] },
      { title: 'Activity Logs', href: '/activity', icon: History, keywords: ['audit'] },
      { title: 'Developer Documentation', href: '/developers', icon: BookOpen, shortcut: 'd', keywords: ['docs', 'api', 'sdk', 'help'] },
      { title: 'Settings', href: '/settings', icon: Settings, shortcut: 's', keywords: ['profile', 'password', '2fa', 'sessions'] },
    ],
  },
];

export const DASHBOARD_NAV_ITEMS: NavItem[] = DASHBOARD_NAV.flatMap((g) => g.items);

export const ADMIN_NAV: NavGroup[] = [
  {
    label: 'Platform',
    items: [
      { title: 'Admin Overview', href: '/admin', icon: Gauge },
      { title: 'Users', href: '/admin/users', icon: Users },
      { title: 'Organizations', href: '/admin/organizations', icon: Building2 },
      { title: 'Projects', href: '/admin/projects', icon: FolderKanban },
      { title: 'Assets', href: '/admin/assets', icon: Images },
      { title: 'Plans', href: '/admin/plans', icon: Tags },
    ],
  },
  {
    label: 'Resources',
    items: [
      { title: 'Storage & Bandwidth', href: '/admin/storage', icon: HardDrive },
      { title: 'API Limits', href: '/admin/limits', icon: Gauge },
      { title: 'System Settings', href: '/admin/settings', icon: Wrench },
      { title: 'Backups', href: '/admin/backups', icon: Database },
    ],
  },
  {
    label: 'Operations',
    items: [
      { title: 'Workers & Queues', href: '/admin/queues', icon: Cpu },
      { title: 'Failed Jobs', href: '/admin/failed-jobs', icon: TriangleAlert },
      { title: 'Server Health', href: '/admin/health', icon: Server },
      { title: 'System Logs', href: '/admin/logs/system', icon: ScrollText },
      { title: 'Security Logs', href: '/admin/logs/security', icon: ShieldAlert },
      { title: 'Audit Logs', href: '/admin/logs/audit', icon: Activity },
    ],
  },
];

export const ADMIN_NAV_ITEMS: NavItem[] = ADMIN_NAV.flatMap((g) => g.items);

/** True when `pathname` is within `href` (exact for roots like /admin). */
export function isActivePath(pathname: string, href: string): boolean {
  if (href === '/admin') return pathname === '/admin';
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Labels for nested route segments used by the breadcrumbs. */
export const SUB_ROUTE_LABELS: Record<string, string> = {
  '/media/': 'Asset',
  '/projects/': 'Project settings',
};
