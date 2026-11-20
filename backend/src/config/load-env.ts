/**
 * Loads .env from the workspace root or the backend package directory.
 * Imported for side effects before any module that reads process.env.
 */
import dotenv from 'dotenv';
import path from 'node:path';

// backend/ (npm workspace) or the repository root, depending on the cwd.
dotenv.config({ path: path.resolve(process.cwd(), '.env'), override: false });
dotenv.config({ path: path.resolve(process.cwd(), '..', '.env'), override: false });
dotenv.config({ path: path.resolve(process.cwd(), '..', '..', '.env'), override: false });
