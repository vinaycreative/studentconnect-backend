export {
  createPublicDbClient as authClient,
  createServiceDbClient as serviceClient,
  createUserDbClient as userClient,
  type TypedSupabaseClient,
} from '../config/db.js';
