import { assertTestDatabase } from "./helpers/test-db.js";

// Runs before every test file. If MONGODB_URI does not point at a "*_test" database the whole
// suite refuses to start, so no test can ever reach a development or production database.
assertTestDatabase(process.env.MONGODB_URI);
