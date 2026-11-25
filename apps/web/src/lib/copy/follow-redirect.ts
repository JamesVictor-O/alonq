import { getAddress, isAddress } from "viem";

/**
 * Where an old "Follow a trader" link goes now: with a leader, their profile with the copy panel open;
 * without one, Find traders. Pure, so it's tested.
 */
export function followRedirect(leader: string | null): string {
  const l = leader?.trim();
  return l && isAddress(l, { strict: false }) ? `/traders/${getAddress(l)}?copy=1` : "/traders";
}
