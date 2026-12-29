// How long the live loop waits at each step. The defaults suit any cluster. A company whose
// Prometheus reads every 2 s can go much faster (see deploy/kaval.ts).

const num = (name: string, fallback: number) => Number(process.env[name] ?? fallback);

/** From the alert to the start of the investigation, so there is enough data to compare. */
export const delayS = () => num("KAVAL_INVESTIGATE_DELAY_S", 45);
/** How long the service must stay normal after a fix. */
export const recoverMs = () => num("KAVAL_RECOVER_S", 60) * 1000;
export const giveUpMs = () => num("KAVAL_GIVE_UP_S", 180) * 1000;
export const tickMs = () => num("KAVAL_RECOVER_TICK_S", 5) * 1000;
/** The traffic behind each recovery reading. */
export const recoverWindowS = () => Math.max(5, Math.round(num("KAVAL_RECOVER_WINDOW_S", 30)));
/** A lasting code fix replaces a release that already works, so it is watched for at least 15 s. */
export const patchWatchMs = () => Math.max(15000, recoverMs());
/** Every reading looks back over its window, so this much traffic was normal when Kaval says "recovered". */
export const normalS = () => Math.max(recoverWindowS(), Math.round(recoverMs() / 1000));
