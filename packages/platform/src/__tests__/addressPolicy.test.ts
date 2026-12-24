import { networkOf, createAddressPolicy } from "../addressPolicy";

const closed = createAddressPolicy({ allowedPrivateCidrs: "" });
const unset = createAddressPolicy({ allowedPrivateCidrs: undefined });

const PUBLIC = ["8.8.8.8", "1.1.1.1", "93.184.216.34", "2606:4700::1111", "::ffff:8.8.8.8", "64:ff9b::808:808", "2002:808:808::1"];

const PRIVATE = [
  "127.0.0.1", "127.255.255.254", "10.0.0.1", "172.16.0.1", "172.31.255.255", "192.168.1.1", "100.64.0.1",
  "::1", "fd12:3456::1", "fc00::1",
  "::ffff:127.0.0.1", "::ffff:a00:1", "64:ff9b::a00:1", "2002:a00:1::1", "2002:7f00:1::",
];

const ALWAYS_BLOCKED = [
  // Link-local and cloud metadata
  "169.254.169.254", "169.254.0.1", "fe80::1", "febf::1", "fd00:ec2::254", "fd00:ec2::23", "fd00:c1::a9fe:a9fe", "fd00:42::42", "100.100.100.200", "168.63.129.16", "fd20:ce::254",
  "::ffff:169.254.169.254", "::ffff:a9fe:a9fe", "64:ff9b::a9fe:a9fe", "2002:a9fe:a9fe::1", "::ffff:100.100.100.200",
  // Unspecified, broadcast, multicast
  "0.0.0.0", "0.1.2.3", "::", "255.255.255.255", "224.0.0.1", "239.255.255.255", "ff02::1", "::ffff:0.0.0.0",
  // Reserved, documentation, benchmarking, tunnels
  "192.0.0.192", "192.0.2.1", "192.88.99.1", "198.18.0.1", "198.51.100.1", "203.0.113.1", "240.0.0.1",
  "2001:db8::1", "2001::1", "100::1", "fec0::1", "64:ff9b:1::808:808", "::ffff:0:808:808",
  // Outside the range handed out for global use, including the old IPv4-compatible form of 127.0.0.1
  "::7f00:1", "::a9fe:a9fe", "4000::1", "5f00::1",
];

describe("addresses", () => {
  it.each(PUBLIC)("%s is allowed", (address) => {
    expect(closed.check(address)).toBeNull();
    expect(unset.check(address)).toBeNull();
  });

  it.each(PRIVATE)("%s is private: blocked when the list is empty, allowed when it is unset", (address) => {
    expect(closed.check(address)).toBe("private address");
    expect(unset.check(address)).toBeNull();
  });

  it.each(ALWAYS_BLOCKED)("%s is always blocked, even when it is listed", (address) => {
    const everything = createAddressPolicy({ allowedPrivateCidrs: "0.0.0.0/0, ::/0" });
    for (const policy of [closed, unset, everything]) {
      expect(policy.check(address)).toEqual(expect.any(String));
    }
  });

  it.each(["", "example.com", "127.1", "0x7f000001", "2130706433", "0177.0.0.1", "fe80::1%eth0"])(
    "%j is not an address in standard form, so it is blocked",
    (address) => {
      expect(unset.check(address)).toEqual(expect.any(String));
    }
  );
});

describe("MONITOR_ALLOWED_PRIVATE_CIDRS", () => {
  const listed = createAddressPolicy({ allowedPrivateCidrs: "10.1.0.0/16, fd12::/16" });

  it.each([
    ["10.1.2.3", true],
    ["10.2.0.1", false],
    ["127.0.0.1", false],
    ["::ffff:10.1.2.3", true],
    ["::ffff:10.2.0.1", false],
    ["fd12::9", true],
    ["fd13::9", false],
    ["8.8.8.8", true],
  ])("%s allowed: %s", (address, allowed) => {
    expect(listed.check(address) === null).toBe(allowed);
  });

  it.each(["10.0.0.0", "10.0.0.0/33", "private", "10.0.0.0/8;192.168.0.0/16"])("refuses to start with %j", (value) => {
    expect(() => createAddressPolicy({ allowedPrivateCidrs: value })).toThrow("MONITOR_ALLOWED_PRIVATE_CIDRS");
  });

  it("reports whether private targets are open", () => {
    expect([unset.allowsAllPrivate, closed.allowsAllPrivate, listed.allowsAllPrivate]).toEqual([true, false, false]);
  });
});

it.each([
  ["203.0.113.7", "203.0.113.7"],
  ["::ffff:203.0.113.7", "203.0.113.7"],
  ["2001:db8:1:2:aaaa::1", "2001:db8:1:2::/64"],
  ["2001:db8::9", "2001:db8:0:0::/64"],
  ["unknown", "unknown"],
])("networkOf(%s) is %s", (address, network) => {
  expect(networkOf(address)).toBe(network);
});
