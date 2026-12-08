import { useReducedMotion } from 'motion/react';
import { useEffect, useState } from 'react';
import type {
  PublicRosterMemberDTO,
  SectionDTO,
  SectionSpaceItemDTO,
  SpaceItemType,
  UserDTO,
  UserRole,
} from '../../lib/types';

/**
 * Privacy-filtered peer profile. Only safe public fields are retained so
 * email_or_handle, preferences, and attendance are never rendered in rosters.
 */
export interface SafeRosterProfile {
  id: string;
  name: string;
  role: UserRole;
  roll_number: string | null;
  lab_batch: string;
}

export function toSafeRosterProfile(member: PublicRosterMemberDTO | UserDTO): SafeRosterProfile {
  return {
    id: member.id,
    name: member.name,
    role: member.role,
    roll_number: member.roll_number,
    lab_batch: member.lab_batch,
  };
}

export function buildSafeRosterMap(
  members: ReadonlyArray<PublicRosterMemberDTO | UserDTO>,
): Map<string, SafeRosterProfile> {
  const map = new Map<string, SafeRosterProfile>();
  for (const m of members) {
    map.set(m.id, toSafeRosterProfile(m));
  }
  return map;
}

export function resolveMemberRoleBadge(
  profile: Pick<SafeRosterProfile, 'id' | 'role'>,
  section: SectionDTO | null,
): { label: string; tone: 'cr' | 'staff' | 'default' } {
  if (section?.primary_cr_user_id === profile.id) {
    return { label: 'Primary CR', tone: 'cr' };
  }
  if (section?.backup_cr_user_id === profile.id) {
    return { label: 'Backup CR', tone: 'cr' };
  }
  if (profile.role === 'teacher') {
    return { label: 'Teacher', tone: 'staff' };
  }
  if (profile.role === 'admin') {
    return { label: 'Admin', tone: 'staff' };
  }
  if (profile.role === 'cr') {
    return { label: 'Class Rep', tone: 'cr' };
  }
  return { label: 'Student', tone: 'default' };
}

export function resolveAuthorDisplay(
  authorId: string,
  itemType: SpaceItemType,
  currentUser: UserDTO,
  rosterById: ReadonlyMap<string, SafeRosterProfile>,
  section: SectionDTO | null,
): { name: string; roleBadge: { label: string; tone: 'cr' | 'staff' | 'default' } | null } {
  const fromRoster = rosterById.get(authorId);
  if (fromRoster) {
    const badge = resolveMemberRoleBadge(fromRoster, section);
    return {
      name: fromRoster.name,
      roleBadge: badge.label === 'Student' ? null : badge,
    };
  }

  if (authorId === currentUser.id) {
    const badge = resolveMemberRoleBadge(
      { id: currentUser.id, role: currentUser.role },
      section,
    );
    return {
      name: currentUser.name,
      roleBadge: badge.label === 'Student' ? null : badge,
    };
  }

  if (itemType === 'chat_note') {
    return { name: 'Section Member', roleBadge: null };
  }
  return { name: 'Faculty / Coordinator', roleBadge: { label: 'Staff', tone: 'staff' } };
}

export function formatSpaceTimestamp(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(dt);
}

export function sortSpaceItems(
  items: ReadonlyArray<SectionSpaceItemDTO>,
): SectionSpaceItemDTO[] {
  return [...items].sort((a, b) => {
    if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1;
    return b.created_at.localeCompare(a.created_at);
  });
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0]?.[0] ?? '';
  const second = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '';
  return `${first}${second}`.toUpperCase();
}

export function useSpacesReducedMotion(explicit?: boolean): boolean {
  const osReduced = useReducedMotion() ?? false;
  const [domReduced, setDomReduced] = useState<boolean>(() =>
    typeof document !== 'undefined'
      ? document.documentElement.getAttribute('data-reduced-motion') === 'true'
      : false,
  );

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    const root = document.documentElement;
    const sync = () => setDomReduced(root.getAttribute('data-reduced-motion') === 'true');
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ['data-reduced-motion'] });
    return () => observer.disconnect();
  }, []);

  return Boolean(explicit || osReduced || domReduced);
}
