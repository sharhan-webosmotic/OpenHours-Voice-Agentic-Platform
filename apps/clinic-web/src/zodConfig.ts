import { z } from 'zod';

/**
 * Zod without its compiled validators (1.6 M9).
 *
 * Zod 4 tests whether it may build validators with `new Function` the first time it parses an
 * object, and the content security policy forbids that, as it should: no `unsafe-eval`. Zod
 * falls back by itself, but the test is still a policy violation the browser logs on every
 * page load. Turning it off here keeps the console clean, so a real violation stands out.
 * Imported first in `main.tsx`, because the configuration is parsed as soon as it is imported.
 */
z.config({ jitless: true });
