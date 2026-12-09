'use strict';

/**
 * How a log line LOOKS to a person (1.7, 2026-12-09). One file for both places a person reads
 * the logs: the development console (through `pretty-transport.cjs`) and the production
 * viewer (`pnpm --filter @clinicai/api logs:pretty`, which finds this file by name).
 *
 * THE LOG ITSELF STAYS JSON IN PRODUCTION. One object per line is what can be searched,
 * filtered with grep and shipped to a log service; colour codes would break all three. This
 * only changes how a line is shown, never what is stored.
 *
 * Each line reads: time, level in its colour, the event, a summary of what happened, and the
 * ids to search by, dimmed at the end. Anything else on the line (an error and its stack, the
 * SQL of a slow query, audit metadata) is printed underneath.
 */

/** Fields shown in the one-line summary, so they are not printed again underneath. */
const SHOWN = [
  'pid',
  'hostname',
  'req',
  'res',
  'responseTime',
  'requestId',
  'organisationId',
  'userId',
  'role',
  'event',
  'tool',
  'outcome',
  'status',
  'ms',
  'callId',
  'service',
  'operation',
  'ok',
  'entityType',
  'entityId',
  'method',
  'route',
];

const statusText = (status, colors) => {
  const text = String(status);
  if (status >= 500) return colors.red(colors.bold(text));
  if (status >= 400) return colors.yellow(text);
  return colors.green(text);
};

const outcomeText = (outcome, colors) => {
  if (outcome === 'ok') return colors.green('ok');
  if (outcome === 'refused') return colors.yellow('refused');
  return colors.red(colors.bold(String(outcome)));
};

const millis = (ms, colors) => {
  if (typeof ms !== 'number') return '';
  const text = `${String(Math.round(ms))}ms`;
  return ms >= 1000 ? colors.red(text) : ms >= 500 ? colors.yellow(text) : colors.gray(text);
};

/** What happened, in a few words, by the kind of line. */
const summaryOf = (log, message, colors) => {
  if (log.req !== undefined && log.res !== undefined) {
    return [
      colors.bold(String(log.req.method)),
      String(log.req.url),
      '→',
      statusText(log.res.statusCode, colors),
      millis(log.responseTime, colors),
    ].join(' ');
  }
  switch (log.event) {
    case 'voice.tool_call':
      return [
        colors.bold(String(log.tool)),
        '→',
        outcomeText(log.outcome, colors),
        millis(log.ms, colors),
        log.callId === undefined ? '' : colors.gray(`call ${String(log.callId)}`),
      ].join(' ');
    case 'external.call':
      return [
        `${String(log.service)} ${String(log.operation)}`,
        '→',
        log.ok === true ? colors.green('ok') : colors.red(colors.bold('failed')),
        millis(log.ms, colors),
      ].join(' ');
    case 'http.slow_request':
      return [
        colors.bold(String(log.method)),
        String(log.route),
        '→',
        statusText(log.status, colors),
        millis(log.ms, colors),
      ].join(' ');
    default:
      break;
  }
  // An audited action's message is its event name, already shown in front.
  const parts = message === undefined || message === log.event ? [] : [String(message)];
  if (log.entityType !== undefined) {
    parts.push(colors.gray(`${String(log.entityType)} ${String(log.entityId ?? '')}`));
  }
  if (log.status !== undefined) parts.push(statusText(log.status, colors));
  if (log.ms !== undefined) parts.push(millis(log.ms, colors));
  return parts.join(' ');
};

/** The ids a line can be searched by, dimmed so they do not compete with what happened. */
const idsOf = (log, colors) => {
  const ids = [];
  if (log.requestId !== undefined) ids.push(`req ${String(log.requestId)}`);
  if (log.organisationId !== undefined) ids.push(`org ${String(log.organisationId)}`);
  if (log.userId !== undefined) {
    ids.push(`user ${String(log.userId)}${log.role === undefined ? '' : ` (${String(log.role)})`}`);
  }
  return ids.length === 0 ? '' : colors.gray(`  ${ids.join('  ')}`);
};

module.exports = {
  colorize: true,
  translateTime: 'SYS:yyyy-mm-dd HH:MM:ss.l',
  ignore: SHOWN.join(','),
  customColors: 'trace:gray,debug:blue,info:green,warn:yellow,error:red,fatal:bgRed',
  messageFormat: (log, messageKey, _levelLabel, { colors }) => {
    const event = log.event === undefined ? '' : `${colors.cyan(colors.bold(String(log.event)))}  `;
    return `${event}${summaryOf(log, log[messageKey], colors)}${idsOf(log, colors)}`;
  },
};
