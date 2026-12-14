// Chrome policy owns the authority. The local flag only prevents a downgrade on policy loss.
export async function managedEnrollment(name: string, managed: Pick<chrome.storage.StorageArea, 'get'> | undefined,
  local: Pick<chrome.storage.StorageArea, 'get' | 'set'>) {
  const raw = (await managed?.get('OrganizationTrust'))?.OrganizationTrust;
  const marker = (await local.get(name))[name];
  if (raw !== undefined) {
    if (typeof raw !== 'string') throw new Error('invalid_organization_access');
    const profiles = JSON.parse(raw);
    if (!profiles || typeof profiles !== 'object' || Array.isArray(profiles)) throw new Error('invalid_organization_access');
    if (Object.hasOwn(profiles, name)) {
      if (marker !== true) await local.set({ [name]: true });
      return profiles[name] as unknown;
    }
  }
  if (marker !== undefined) throw new Error('invalid_organization_access');
  return undefined;
}
