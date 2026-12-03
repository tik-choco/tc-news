import { createDidIdentity, parseStoredDidIdentity, type DidIdentity } from "@tik-choco/mistai/identity";

type JsonStorage = Pick<Storage, "getItem" | "setItem">;

const identityKey = "tc-news-did-identity-v1";

export function loadStoredDidIdentity(storage: JsonStorage = localStorage): DidIdentity | undefined {
  try {
    return parseStoredDidIdentity(storage.getItem(identityKey));
  } catch {
    return undefined;
  }
}

export async function ensureDidIdentity(storage: JsonStorage = localStorage): Promise<DidIdentity> {
  const stored = loadStoredDidIdentity(storage);
  if (stored) return stored;

  const identity = await createDidIdentity();
  storage.setItem(identityKey, JSON.stringify(identity));
  return identity;
}
