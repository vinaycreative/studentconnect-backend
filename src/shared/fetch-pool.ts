const MAX_CONCURRENT_REQUESTS = 32;
const pending: Array<() => void> = [];
let active = 0;

const acquire = async () => {
  if (active < MAX_CONCURRENT_REQUESTS) {
    active += 1;
    return;
  }

  await new Promise<void>((resolve) => pending.push(resolve));
};

const release = () => {
  const next = pending.shift();
  if (next) next();
  else active -= 1;
};

const nativeFetch = globalThis.fetch.bind(globalThis);

/** Keeps bursts of API requests from opening an unbounded number of Supabase HTTP sockets. */
export const supabaseFetch: typeof fetch = async (input, init) => {
  await acquire();
  try {
    return await nativeFetch(input, init);
  } finally {
    release();
  }
};
