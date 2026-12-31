import { Phone } from 'lucide-react';
import { cn } from '../../../components/ui/cn';
import { callLines, type CallAnswers } from './sampleCall';

/**
 * A short example call, made from the answers beside it as they are typed.
 *
 * It shows why each question is asked: an answer nobody gave is a caller nobody can help. It is
 * an example and says so, because the exact words are the prompt's.
 */
export const CallPreview = ({ answers }: { readonly answers: CallAnswers }) => (
  <aside
    aria-label="Example call"
    className="flex flex-col gap-4 rounded-card border border-border-chrome/70 bg-surface-muted p-5"
  >
    <div className="flex items-center gap-3">
      <span
        aria-hidden="true"
        className="grid size-9 shrink-0 place-items-center rounded-full bg-accent text-inverse"
      >
        <Phone size={16} />
      </span>
      <div className="flex flex-col">
        <h3 className="m-0 font-semibold text-default text-sm">Example call</h3>
        <span className="text-muted text-xs">Changes as you type</span>
      </div>
    </div>
    <ol className="m-0 flex list-none flex-col gap-4 p-0">
      {callLines(answers).map(({ caller, agent, needs }) => (
        <li key={needs} className="flex flex-col gap-1.5 text-sm leading-snug">
          {caller !== '' && (
            <p className="m-0 max-w-[85%] self-end rounded-2xl rounded-br-md bg-ink px-3.5 py-2 text-inverse">
              <span className="sr-only">Caller: </span>
              {caller}
            </p>
          )}
          <p
            className={cn(
              'm-0 max-w-[90%] self-start break-words rounded-2xl rounded-bl-md border px-3.5 py-2',
              agent === undefined
                ? 'border-border-strong border-dashed text-muted'
                : 'border-transparent bg-surface text-default shadow-control',
            )}
          >
            <span className="sr-only">AI receptionist: </span>
            {agent ?? `Cannot answer yet. Needs ${needs}.`}
          </p>
        </li>
      ))}
    </ol>
    <p className="m-0 text-muted text-xs">
      An example only. The prompt in Sarvam decides the exact words.
    </p>
  </aside>
);
