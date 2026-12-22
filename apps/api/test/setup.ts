import path from 'node:path';
import { config } from 'dotenv';

config({ path: path.resolve(__dirname, '../../../.env'), quiet: true });
process.env.NODE_ENV = 'test';
process.env.DATABASE_APP_URL = process.env.TEST_DATABASE_APP_URL;
