import { createHash } from "crypto";

const MIN_LENGTH = 32;

/**
 * SHA-256 of every signing secret that has stood in this public repository, so the values aren't
 * published a second time here. Anyone can sign a token with them (E1).
 */
const PUBLISHED_SECRETS: ReadonlySet<string> = new Set([
  "712da17fb0822e57fb592263855560e98bdf353584898988c52663456c3ca764",
  "9e1b0dad174f53f53ef21c3b0a91a1383efddfa3b72b4b649f8d6caec7272b91",
  "a373a129976decc173d7db1589b9680d0e68904ad7e8c657c3b8e03a1292cc0c",
  "bf671ffc4f73c62b3e354ad2e6a14d9ff7c99cf6772b4e54b604ab6d1b7ddd4f",
  "9e14d80acb9af31e41bfdfe6a2b59f6a5dd3867ff4293b61db381ccf97dd88f0",
  "9929cd0c7769191060bf6dadadb0e547345f4d8dd482bc3c691863cb39788ba8",
  "90b4850fee716786a66ed6b0417084815afcf27b18d46e0f605dd668504fa1fe",
  "543f47990d55925c6c7b1555907a64d7ff09e849a2e103664692224e25bddf79",
  "ad93ff25ca504012c4f8aa060371e20773b91dc542b23816a3c731ad0e90a628",
  "7938b517e62cb76f8c5d4b681e34b6c28c4765d958463436930305ddbde76472",
  "76c8ea945bdbc60f6c5129559fd8ac4d187a778ad50b38d74a6280ee9faf128a",
  "237151b5b274b8796b574eb8c29abf9be08a9c4204e4022142a6000ce1fbcaae",
]);

const PLACEHOLDER = /change[\s_-]*(this|me)/i;

export function isPlaceholder(value: string): boolean {
  return PLACEHOLDER.test(value);
}

/** Returns what is wrong with a signing secret, or null. The answer never contains the value. */
export function describeUnsafeSecret(value: string | undefined, published = PUBLISHED_SECRETS): string | null {
  if (!value) {
    return "is missing";
  }
  if (isPlaceholder(value)) {
    return "is still a placeholder";
  }
  if (published.has(createHash("sha256").update(value).digest("hex"))) {
    return "has been published and is known to everyone";
  }
  return value.length < MIN_LENGTH ? `is shorter than ${MIN_LENGTH} characters` : null;
}
