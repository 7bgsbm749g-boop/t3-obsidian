/** A false legacy CAS result cannot establish whether disk was changed. */
export type FinalWriteOutcome={status:'no-write'|'written-unverified'|'unknown'|'verified'};
