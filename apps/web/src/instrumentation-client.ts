import { z } from 'zod'

// Runs in the browser before any application module, so it applies to every
// schema. Client-side validation speaks Arabic; `jitless` because zod otherwise
// probes `new Function()`, which the Content-Security-Policy (rightly) blocks.
z.config({ ...z.locales.ar(), jitless: true })
