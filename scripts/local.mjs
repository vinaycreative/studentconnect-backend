import { spawnSync } from 'node:child_process';
import { localEnv } from './local-env.mjs';

const action = process.argv[2];
if (process.argv.length !== 3) throw new Error('Extra arguments are forbidden');
const commands = { start: ['supabase', ['start']], stop: ['supabase', ['stop']], reset: ['supabase', ['db', 'reset', '--local', '--yes']], dev: ['node', ['--import', 'tsx', 'src/server.ts']] };
if (!commands[action]) throw new Error('Unknown local action');
const [command, args] = commands[action];
const result = spawnSync(command, args, { stdio: 'inherit', env: action === 'dev' ? { ...process.env, ...localEnv(), NODE_ENV: 'development' } : process.env });
process.exit(result.status ?? 1);
