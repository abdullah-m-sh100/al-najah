/**
 * The only place the real time is read for authentication. The session service takes a `Clock` so expiry
 * boundaries can be tested by moving time instead of sleeping (contract §2.6.1, "Testability requirement").
 */
export type Clock = () => Date;

export const systemClock: Clock = () => new Date();
