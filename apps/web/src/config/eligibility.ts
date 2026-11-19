/**
 * Where ALONQ can't be offered. Stock Tokens aren't available to US persons, and sanctioned regions are
 * excluded. Verify this list against Robinhood's current Stock Token terms before mainnet.
 * ISO 3166-1 alpha-2. Regions without their own code (Crimea, Donetsk, Luhansk) are covered by the
 * attestation, not the IP check.
 */
export const restrictedCountries: Record<string, string> = {
  US: "the United States",
  CU: "Cuba",
  IR: "Iran",
  KP: "North Korea",
  SY: "Syria",
  RU: "Russia",
  BY: "Belarus",
};

/** Bump the version when the attestation text changes, so everyone attests again. */
export const ATTESTATION_KEY = "alonq.attestation.v1";
