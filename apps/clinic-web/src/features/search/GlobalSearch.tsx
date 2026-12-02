import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { useNavigate } from 'react-router';
import { Search } from 'lucide-react';
import { cn } from '../../components/ui/cn';
import { useGlobalSearch, type SearchHit } from './useGlobalSearch';

/**
 * The top bar's search box: patients, appointments and calls at once (see useGlobalSearch).
 *
 * A combobox with `aria-activedescendant`: focus stays in the field while the arrow keys move
 * through the results, Enter opens one, Escape closes the list. Ctrl+K (Cmd+K on a Mac)
 * focuses the field from anywhere, which is what the chip beside it promises.
 *
 * Results navigate by ID only. The term itself never reaches the address bar, because it is
 * usually a patient's name or number (apps/clinic-web/CLAUDE.md).
 */

const LISTBOX_ID = 'global-search-results';
const optionId = (hit: SearchHit): string => `global-search-${hit.id}`;

const useFocusShortcut = (target: RefObject<HTMLInputElement | null>): void => {
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        target.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [target]);
};

export const GlobalSearch = () => {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const { term, groups, callsNeedDigits } = useGlobalSearch(value);
  useFocusShortcut(inputRef);

  const hits = groups.flatMap((group) => group.hits);
  const loading = groups.some((group) => group.loading);
  const showList = open && term !== '';
  const activeHit = hits[Math.min(active, hits.length - 1)];

  const choose = (hit: SearchHit): void => {
    setOpen(false);
    setValue('');
    inputRef.current?.blur();
    void navigate(hit.to);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Escape') {
      setOpen(false);
      return;
    }
    if (hits.length === 0) {
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current) => (current + step + hits.length) % hits.length);
    } else if (event.key === 'Enter' && showList && activeHit !== undefined) {
      event.preventDefault();
      choose(activeHit);
    }
  };

  return (
    <div className="relative hidden w-[360px] min-w-0 max-w-full xl:block">
      <label htmlFor="global-search" className="sr-only">
        Search patients, appointments or calls
      </label>
      <Search
        size={18}
        aria-hidden="true"
        className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3.5 text-subtle"
      />
      <input
        ref={inputRef}
        id="global-search"
        type="search"
        role="combobox"
        autoComplete="off"
        aria-expanded={showList}
        aria-controls={LISTBOX_ID}
        aria-autocomplete="list"
        aria-activedescendant={
          showList && activeHit !== undefined ? optionId(activeHit) : undefined
        }
        value={value}
        placeholder="Search patients, appointments or calls…"
        onChange={(event) => {
          setValue(event.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => {
          setOpen(true);
        }}
        onBlur={() => {
          setOpen(false);
        }}
        onKeyDown={onKeyDown}
        className="h-10 w-full rounded-full border border-border-chrome bg-surface pr-12 pl-[42px] text-sm text-default shadow-control placeholder:text-subtle focus:border-accent focus:outline-none"
      />
      <span
        aria-hidden="true"
        className="-translate-y-1/2 pointer-events-none absolute top-1/2 right-2.5 grid h-6 min-w-[27px] place-items-center rounded-full bg-surface-muted px-1.5 text-subtle text-xs"
      >
        ⌘K
      </span>

      <span className="sr-only" aria-live="polite">
        {showList && !loading ? `${String(hits.length)} results` : ''}
      </span>

      {showList && (
        <div
          id={LISTBOX_ID}
          role="listbox"
          aria-label="Search results"
          className="absolute top-12 right-0 left-0 z-40 max-h-[420px] overflow-y-auto rounded-2xl border border-border-chrome bg-surface p-2 shadow-control"
        >
          {groups.map((group) => (
            <div key={group.key} role="group" aria-label={group.label} className="py-1">
              <div className="px-3 py-1 font-semibold text-subtle text-xs uppercase tracking-wide">
                {group.label}
              </div>
              {group.failed ? (
                <div className="px-3 py-1.5 text-danger text-sm">
                  Could not search {group.label.toLowerCase()}. Try again.
                </div>
              ) : group.hits.length === 0 ? (
                <div className="px-3 py-1.5 text-muted text-sm">
                  {group.loading ? 'Searching…' : 'No matches'}
                </div>
              ) : (
                group.hits.map((hit) => (
                  <div
                    key={hit.id}
                    id={optionId(hit)}
                    role="option"
                    aria-selected={hit === activeHit}
                    // mousedown, not click: a click lands after the field's blur closed the list.
                    onMouseDown={(event) => {
                      event.preventDefault();
                      choose(hit);
                    }}
                    onMouseEnter={() => {
                      setActive(hits.indexOf(hit));
                    }}
                    className={cn(
                      'cursor-pointer rounded-xl px-3 py-2',
                      hit === activeHit && 'bg-surface-muted',
                    )}
                  >
                    <div className="truncate font-semibold text-default text-sm">{hit.title}</div>
                    {hit.detail !== '' && (
                      <div className="truncate text-muted text-xs">{hit.detail}</div>
                    )}
                  </div>
                ))
              )}
            </div>
          ))}
          {callsNeedDigits && (
            <div className="px-3 pt-1 pb-1.5 text-subtle text-xs">
              Type at least two digits of a number to search calls as well.
            </div>
          )}
        </div>
      )}
    </div>
  );
};
