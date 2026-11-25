/**
 * Where ALONQ can't be offered: the same list the EligibilityRegistry blocks onchain
 * (contracts/script/DeployBase.s.sol `_blocked`). Stock Tokens aren't offered to U.S. persons, and these
 * jurisdictions are excluded; verify against Robinhood's current Stock Token terms before mainnet.
 * ISO 3166-1 alpha-2. Regions without their own code (Crimea, Donetsk, Luhansk) are covered by the
 * attestation text, not the country list.
 */
export const restrictedCountries: Record<string, string> = {
  US: "the United States",
  CA: "Canada",
  GB: "the United Kingdom",
  CH: "Switzerland",
  AE: "the United Arab Emirates",
  CU: "Cuba",
  IR: "Iran",
  KP: "North Korea",
  SY: "Syria",
  RU: "Russia",
  BY: "Belarus",
};

/** Where the terms a wallet attests to live (until a dedicated terms page exists). */
export const TERMS_URL = "https://github.com/JamesVictor-O/alonq#security-model";

/** ISO 3166-1 alpha-2 codes for the country picker; names come from Intl.DisplayNames. */
export const COUNTRY_CODES = (
  "AD AE AF AG AI AL AM AO AR AT AU AW AZ BA BB BD BE BF BG BH BI BJ BM BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CL " +
  "CM CN CO CR CU CV CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FR GA GB GD GE GH GI GM GN GQ GR GT GW GY HK " +
  "HN HR HT HU ID IE IL IN IQ IR IS IT JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA " +
  "MC MD ME MG MH MK ML MM MN MO MR MT MU MV MW MX MY MZ NA NE NG NI NL NO NP NR NZ OM PA PE PG PH PK PL PR PS PT PW " +
  "PY QA RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SY SZ TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA " +
  "UG US UY UZ VA VC VE VN VU WS YE ZA ZM ZW"
).split(" ");
