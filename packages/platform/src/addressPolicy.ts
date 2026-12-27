import net from "net";
import ipaddr from "ipaddr.js";

type Address = ipaddr.IPv4 | ipaddr.IPv6;
type Cidr = [Address, number];

/** Metadata services that sit in ranges which are otherwise public or private. */
const METADATA = new Set([
  "100.100.100.200", // Alibaba Cloud
  "168.63.129.16", // Azure
  "fd00:ec2::254", // AWS
  "fd00:ec2::23", // AWS EKS Pod Identity
  "fd20:ce::254", // Google Cloud
  "fd00:c1::a9fe:a9fe", // Oracle Cloud
  "fd00:42::42", // Scaleway
]);

const PRIVATE_RANGES = new Set(["loopback", "private", "carrierGradeNat", "uniqueLocal"]);

const GLOBAL_IPV6 = ipaddr.IPv6.parseCIDR("2000::/3");
const NAT64 = ipaddr.IPv6.parseCIDR("64:ff9b::/96");
const SIX_TO_FOUR = ipaddr.IPv6.parseCIDR("2002::/16");

export interface AddressPolicy {
  /** Returns why the address may not be contacted, or null when it may. */
  check(address: string): string | null;
  /** True when no list was configured, so every private address is allowed. */
  readonly allowsAllPrivate: boolean;
}

/** Several IPv6 forms carry an IPv4 address. What counts is the address the packet ends up at. */
function destination(address: Address): Address {
  if (!(address instanceof ipaddr.IPv6)) {
    return address;
  }
  const bytes = address.toByteArray();
  if (address.isIPv4MappedAddress()) {
    return address.toIPv4Address();
  }
  if (address.match(NAT64)) {
    return new ipaddr.IPv4(bytes.slice(12));
  }
  if (address.match(SIX_TO_FOUR)) {
    return new ipaddr.IPv4(bytes.slice(2, 6));
  }
  return address;
}

/**
 * Only the standard form is accepted. Shorthand such as "127.1" means different things to different
 * parsers, and the URL parser has already converted it by the time a check is made.
 */
export function parseAddress(address: string): Address | null {
  return net.isIP(address) !== 0 && !address.includes("%") ? destination(ipaddr.parse(address)) : null;
}

/** One client usually owns a whole /64 of IPv6 addresses, so limits count that as one caller. */
export function networkOf(address: string): string {
  const parsed = parseAddress(address);
  if (!(parsed instanceof ipaddr.IPv6)) {
    return parsed?.toString() ?? address;
  }
  return `${parsed.parts.slice(0, 4).map((part) => part.toString(16)).join(":")}::/64`;
}

function parseCidrs(value: string): Cidr[] {
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      try {
        return ipaddr.parseCIDR(entry) as Cidr;
      } catch {
        throw new Error(`MONITOR_ALLOWED_PRIVATE_CIDRS: "${entry}" is not a CIDR such as 10.0.0.0/8`);
      }
    });
}

/**
 * @param allowedPrivateCidrs comma-separated CIDRs. Undefined allows every private address, which
 *   keeps upgraded installations working for one release. An empty string allows none.
 */
export function createAddressPolicy({ allowedPrivateCidrs }: { allowedPrivateCidrs: string | undefined }): AddressPolicy {
  const cidrs = allowedPrivateCidrs === undefined ? null : parseCidrs(allowedPrivateCidrs);

  return {
    allowsAllPrivate: cidrs === null,
    check(value) {
      const address = parseAddress(value);
      if (!address) {
        return "not an IP address";
      }
      if (METADATA.has(address.toString())) {
        return "cloud metadata address";
      }
      const range = address.range() as string;
      if (PRIVATE_RANGES.has(range)) {
        const listed = cidrs === null || cidrs.some((cidr) => cidr[0].kind() === address.kind() && address.match(cidr as never));
        return listed ? null : "private address";
      }
      // Everything that isn't plainly public is refused, so a range unknown today is safe tomorrow.
      if (range !== "unicast" || (address instanceof ipaddr.IPv6 && !address.match(GLOBAL_IPV6))) {
        return "link-local, multicast or reserved address";
      }
      return null;
    },
  };
}
