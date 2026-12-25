import { spawnSync } from 'node:child_process';
import { localEnv } from './local-env.mjs';

// Load non-Supabase local settings such as PORT and CORS_ORIGINS before the
// Supabase runtime values are injected below. The env module intentionally
// skips .env loading when SUPABASE_URL is already present.
if (typeof process.loadEnvFile === 'function') process.loadEnvFile('.env');

const action = process.argv[2];
if (process.argv.length !== 3) throw new Error('Extra arguments are forbidden');
const commands = { start: ['supabase', ['start']], stop: ['supabase', ['stop']], reset: ['supabase', ['db', 'reset', '--local', '--yes']], dev: ['node', ['--import', 'tsx', 'src/server.ts']], worker: ['node', ['--import', 'tsx', 'src/modules/communication/worker/main.ts']] };
if (!commands[action]) throw new Error('Unknown local action');
const [command, args] = commands[action];
const result = spawnSync(command, args, { stdio: 'inherit', env: action === 'dev' || action === 'worker' ? { ...process.env, ...localEnv({ preserveSmtp: true }), NODE_ENV: 'development' } : process.env });
process.exit(result.status ?? 1);
