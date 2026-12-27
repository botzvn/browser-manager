export type PermissionCollection = readonly string[] | ReadonlySet<string> | null | undefined;


function isPermissionArray(permissions: PermissionCollection): permissions is readonly string[] {
  return Array.isArray(permissions);
}


function includesPermission(permissions: PermissionCollection, permission: string): boolean {
  if (isPermissionArray(permissions)) return permissions.includes(permission);
  return permissions?.has(permission) ?? false;
}


export function hasPermission(permissions: PermissionCollection, required: string): boolean {
  if (includesPermission(permissions, "*") || includesPermission(permissions, required)) return true;

  const parts = required.split(":");
  for (let index = 1; index < parts.length; index += 1) {
    const wildcard = `${parts.slice(0, index).join(":")}:*`;
    if (includesPermission(permissions, wildcard)) return true;
  }

  return false;
}


export function hasAllPermissions(permissions: PermissionCollection, required: readonly string[]): boolean {
  return required.every((permission) => hasPermission(permissions, permission));
}


export function hasAnyPermission(permissions: PermissionCollection, required: readonly string[]): boolean {
  return required.some((permission) => hasPermission(permissions, permission));
}
