import { useEffect, useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { FileSpreadsheet, Plus } from 'lucide-react';
import { EmptyState } from '../../components/ui/EmptyState';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { Table } from '../../components/ui/Table';
import { Pager, SearchInput } from '../../components/ui/Toolbar';
import { useCan } from '../../lib/useCan';
import { errorMessage } from '../../lib/problem';
import { clinicToday } from '../../lib/clinicTime';
import { useClinicTimeZone } from '../clinic/api';
import { ImportPatientsDialog } from './ImportPatientsDialog';
import { PatientForm } from './PatientForm';
import { usePatientsQuery } from './api';
import { DIRECTORY_COLUMNS, DirectoryHeader, PatientRow } from './directory';
import { useLive } from '../../lib/live';

/**
 * The patient list, built from `docs/prototype/laptop-08-patients-list.png`.
 *
 * ─── DEVIATIONS FROM THE CAPTURE, RECORDED IN THE FEATURE DOC ──────────────────
 *
 * 1. SEX IS A GLYPH ON THE ROW, NEVER A WORD (the 2026-11-25 redesign). Separate male and
 *    female marks, which differ in shape and are labelled for assistive technology, so the
 *    list can be scanned without repeating "Female" down a column. The word is on the profile.
 * 3. THE COLUMN READS "LAST APPOINTMENT", not the reference's "Last visit". The value counts
 *    a cancelled or missed booking too, and calling that a visit would tell a receptionist a
 *    patient attended when they did not.
 * 2. DATES READ `19 May 2025`, where the capture shows `2025-05-19`. The prototype is
 *    inconsistent with itself here: its calendar and overview both use the human form. The
 *    human form is also the one a receptionist reads out loud.
 *
 * ─── THE SEARCH IS THE SERVER'S ─────────────────────────────────────────────────
 *
 * Debounced and sent as `?q=`, never filtered in the browser. A clinic's patient list is
 * longer than a page, so local filtering would search only the page that happens to be
 * loaded and would quietly fail to find the patient who is on the telephone.
 */

const PAGE_SIZE = 25;

export const PatientsPage = () => {
  const timeZone = useClinicTimeZone();
  const today = clinicToday(timeZone);
  const canWrite = useCan('patients', 'write');

  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  /** Cursors already used, so "previous" can walk back. The first page has none. */
  const [cursors, setCursors] = useState<readonly (string | undefined)[]>([undefined]);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    // 300ms: below the point at which typing feels laggy, above the rate a person types.
    const timer = setTimeout(() => {
      setDebounced(search);
    }, 300);

    return () => {
      clearTimeout(timer);
    };
  }, [search]);

  useEffect(() => {
    // A new search starts a new sequence of pages: the old cursor points at a row the new
    // filter may not return at all.
    setCursors([undefined]);
  }, [debounced]);

  const cursor = cursors[cursors.length - 1];

  const { data, isLoading, isFetching, isError, error, refetch } = usePatientsQuery(
    {
      q: debounced === '' ? undefined : debounced,
      cursor,
      limit: PAGE_SIZE,
    },
    useLive(),
  );

  return (
    <>
      <DirectoryHeader
        tools={
          <>
            <SearchInput
              label="Search patients"
              placeholder="Search name or phone number"
              value={search}
              onChange={setSearch}
            />
            {canWrite && (
              <>
                <Button
                  kind="secondary"
                  onClick={() => {
                    setImporting(true);
                  }}
                >
                  <FileSpreadsheet size={16} aria-hidden="true" />
                  <span>
                    Import <span className="max-sm:sr-only">Patients</span>
                  </span>
                </Button>
                <Button
                  onClick={() => {
                    setAdding(true);
                  }}
                >
                  <Plus size={16} aria-hidden="true" />
                  <span>
                    Add <span className="max-sm:sr-only">Patient</span>
                  </span>
                </Button>
              </>
            )}
          </>
        }
      />

      {isLoading && <TableSkeleton label="Loading the patients" columns={6} />}

      {isError && (
        <div className="flex flex-col items-start gap-3">
          <Alert kind="danger">
            {errorMessage(error, 'The patient list could not be loaded.')}
          </Alert>
          <Button
            kind="secondary"
            onClick={() => {
              void refetch();
            }}
          >
            Try again
          </Button>
        </div>
      )}

      {data !== undefined && data.items.length === 0 && (
        <EmptyState
          title={debounced === '' ? 'No patients yet' : 'Nothing matched that search'}
          body={
            debounced === ''
              ? 'A patient record is created here, or by the voice agent when it books a caller who has not been seen before.'
              : 'Try part of the name, or the last digits of the phone number.'
          }
          action={
            debounced === '' ? (
              canWrite ? (
                <Button
                  onClick={() => {
                    setAdding(true);
                  }}
                >
                  <Plus size={16} aria-hidden="true" />
                  Add Patient
                </Button>
              ) : undefined
            ) : (
              <Button
                kind="secondary"
                onClick={() => {
                  setSearch('');
                }}
              >
                Clear the search
              </Button>
            )
          }
        />
      )}

      {data !== undefined && data.items.length > 0 && (
        <>
          <Table caption="Patients at this clinic" head={DIRECTORY_COLUMNS} stacked>
            {data.items.map((patient) => (
              <PatientRow key={patient.id} patient={patient} timeZone={timeZone} today={today} />
            ))}
          </Table>

          {/* A pager on a single page is two dead buttons. */}
          {(cursors.length > 1 || data.nextCursor !== null) && (
            <Pager
              page={cursors.length}
              hasNext={data.nextCursor !== null}
              busy={isFetching}
              onPrevious={() => {
                setCursors((previous) => previous.slice(0, -1));
              }}
              onNext={() => {
                setCursors((previous) =>
                  data.nextCursor === null ? previous : [...previous, data.nextCursor],
                );
              }}
            />
          )}
        </>
      )}

      {importing && (
        <ImportPatientsDialog
          onClose={() => {
            setImporting(false);
          }}
        />
      )}

      {adding && (
        <PatientForm
          onClose={() => {
            setAdding(false);
          }}
        />
      )}
    </>
  );
};
