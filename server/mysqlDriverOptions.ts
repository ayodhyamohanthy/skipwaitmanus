// Preserve safe-number consumers while carrying unsafe BIGINT values losslessly
// to Drizzle's bigint mapper. No connection address or credential belongs here.
export const MYSQL_INTEGER_OPTIONS = Object.freeze({ supportBigNumbers: true, bigNumberStrings: false } as const);
