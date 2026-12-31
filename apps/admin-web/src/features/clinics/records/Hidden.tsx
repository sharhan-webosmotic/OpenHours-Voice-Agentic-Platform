/**
 * In place of a name or number, which the API never answers to the platform team. `who` is read out,
 * and shown on a phone, where the column headings are gone.
 */
export const Hidden = ({ who }: { readonly who: 'Patient' | 'Caller' }) => (
  <span className="text-muted">
    <span className="md:sr-only">{who} </span>Hidden
  </span>
);
