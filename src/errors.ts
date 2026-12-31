/** Something was refused, and why. Shown without a stack. */
export class Refused extends Error {}
/** A person has to sign in again. */
export class SignedOut extends Error {}
/** KoFEM OS does not know this runner any more. */
export class Removed extends Error {}
/** This job is over: stopped, given to another, or its time is up. */
export class Over extends Error {}
