import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, LogOut } from 'lucide-react';
import { isUserRole, type Role, type UserRole } from '@clinicai/shared';

/**
 * `UserRole`, not `Role`: the voice agent is a principal in the permission matrix and
 * never a signed-in person, so a label for it would be a label nothing can ever show. The
 * type is what keeps it out of this map, and out of any dropdown built from one.
 */
const ROLE_LABELS: Record<UserRole, string> = {
  SUPER_ADMIN: 'Super admin',
  INTERNAL_ADMIN: 'Internal admin',
  CLINIC_OWNER: 'Clinic owner',
  CLINIC_MANAGER: 'Clinic manager',
  DOCTOR: 'Doctor',
  STAFF: 'Staff',
};

/** An impossible role (the voice agent) falls back to a plain string. */
const roleLabel = (role: Role): string => (isUserRole(role) ? ROLE_LABELS[role] : 'Unknown role');

/** `Priya Shah` to `PS`, and a single word to its first two letters. */
const initialsOf = (name: string): string => {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0] ?? '';
  const last = words.length > 1 ? (words.at(-1) ?? '') : '';

  return (last === '' ? first.slice(0, 2) : `${first[0] ?? ''}${last[0] ?? ''}`).toUpperCase();
};

/** The signed-in person, and the only way out of the application. */
export const PersonMenu = ({
  role,
  personName,
  onSignOut,
}: {
  readonly role: Role;
  readonly personName: string;
  readonly onSignOut: () => void;
}) => {
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const signOutButton = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    signOutButton.current?.focus();
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && menu.current?.contains(event.target) !== true) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', dismissOutside, true);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside, true);
    };
  }, [open]);

  return (
    <div
      ref={menu}
      className="relative"
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label="Account menu"
        onClick={() => {
          setOpen((previous) => !previous);
        }}
        className="flex h-11 shrink-0 items-center gap-2.5 rounded-full border border-border-chrome bg-surface p-1 text-left shadow-control hover:border-border-strong sm:pr-3"
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-accent-contrast font-bold text-accent-strong text-xs">
          {initialsOf(personName)}
        </span>
        <span className="hidden flex-col whitespace-nowrap leading-tight md:flex">
          <span className="font-semibold text-default text-sm">{personName}</span>
          <span className="text-muted text-xs">{roleLabel(role)}</span>
        </span>
        <ChevronDown size={16} aria-hidden="true" className="text-muted max-sm:hidden" />
      </button>

      {open && (
        <div
          id={panelId}
          role="dialog"
          aria-label="Account"
          className="absolute top-[54px] right-0 z-50 w-64 max-w-[calc(100vw-2rem)] rounded-2xl border border-border-chrome bg-surface p-2 shadow-popover"
        >
          <div className="flex flex-col px-3 py-2.5">
            <span className="truncate font-semibold text-default text-sm">{personName}</span>
            <span className="text-muted text-xs">{roleLabel(role)}</span>
          </div>
          <button
            ref={signOutButton}
            type="button"
            disabled={signingOut}
            onClick={() => {
              setSigningOut(true);
              onSignOut();
            }}
            className="flex h-10 w-full items-center gap-2.5 rounded-xl px-3 font-semibold text-danger text-sm hover:bg-danger-surface disabled:opacity-60"
          >
            <LogOut size={16} aria-hidden="true" />
            {signingOut ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      )}
    </div>
  );
};
