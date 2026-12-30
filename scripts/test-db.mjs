import { startTestProject, resetTestProject, stopTestProject } from './integration-test-env.mjs';

const action = process.argv[2];
if (process.argv.length !== 3) throw new Error('Expected exactly one test database command.');
if (action === 'start') startTestProject();
else if (action === 'reset') resetTestProject();
else if (action === 'stop') stopTestProject();
else throw new Error(`Unknown test database command: ${action}`);
